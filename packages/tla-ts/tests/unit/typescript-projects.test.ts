import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import { compileTypeScriptFile } from "../../src/cli/typescript";
import { compile } from "../../src/compile";
import { fileSystem } from "../../src/file-system";
import {
  createProgram,
  getRunProgram,
  getRunSourceFile,
  shareParsedFiles,
} from "../../src/typescript/program";
import { compileToJsTla } from "../../src/typescript/spec/compile";
import { compileModelToJsTla } from "../../src/typescript/spec/model";
import { prepareRuntime } from "../../src/typescript/spec/prepare";
import { createMemorySystem, getHostSystem } from "../../src/typescript/system";
import { copyFixtures, runCli, runNode } from "./typescript-cli-harness";

describe("a check of a program in a tsconfig.json project", () => {
  let runtime: ReturnType<typeof prepareRuntime>;

  beforeAll(() => {
    runtime = prepareRuntime(join(import.meta.dirname, "../../ecmascript"));
  });

  const writeModel = (expected: number) => {
    const directory = copyFixtures("passing");
    fileSystem.writeFileSync(join(directory, "package.json"), '{"type":"module"}');
    const path = join(directory, "main.ts");
    const source = `import { total } from "./library.ts";\nexport const isTotal = () => total() === ${expected};\n`;
    fileSystem.writeFileSync(path, source);
    return { directory, path, source };
  };

  it.each(["single entry", "group"])(
    "keeps an import for the next entry only in a group (%s)",
    async (scope) => {
      const entry = writeModel(3);
      const other = join(entry.directory, "other.ts");
      fileSystem.copyFileSync(entry.path, other);
      const library = join(entry.directory, "library.ts");
      const text = fileSystem.readFileSync(library, "utf8");
      const isGrouped = scope === "group";
      const compile = () =>
        shareParsedFiles(async (releaseParsedFiles) => {
          const firstImport = getRunProgram(entry.path)?.getSourceFile(library);
          expect(firstImport).toBeDefined();
          const model = compileModelToJsTla(entry.source, entry.path, runtime, {
            releaseParsedFiles,
          });
          expect(getRunSourceFile(library, text) !== undefined).toBe(isGrouped);
          const nextImport = getRunProgram(other)?.getSourceFile(library);
          expect(nextImport).toBeDefined();
          expect(nextImport === firstImport).toBe(isGrouped);
          return model;
        });
      const model = await (isGrouped ? shareParsedFiles(compile) : compile());
      expect(getRunSourceFile(library, text)).toBeUndefined();
      expect(model.isScript).toBe(false);
      if (!model.isScript) {
        expect(model.learnKeys([]).loadModule("ProgramCode")).toBe(model.loadModule("ProgramCode"));
      }
    },
  );

  it.each([
    ["entry.ts", "NodeJS.UncaughtExceptionOrigin", "origin"],
    ["entry.ts", "Origin", "origin"],
    ["entry.ts", "Report", "Object.values(origin).join()"],
    ["entry.ts", "Choice", "origin"],
    ["entry.js", "NodeJS.UncaughtExceptionOrigin", "origin"],
  ])(
    "calls a function of %s with each value of %s, which only a package in types declares",
    (name, type, value) => {
      const directory = copyFixtures("passing");
      const write = (file: string, text: string) =>
        fileSystem.writeFileSync(join(directory, file), text);
      write("package.json", '{"type":"module"}');
      write(
        "tsconfig.json",
        '{"compilerOptions":{"strict":true,"allowJs":true,"module":"nodenext","allowImportingTsExtensions":true,"noEmit":true,"types":["node"]}}',
      );
      const types = join(directory, "node_modules/@types/node");
      fileSystem.mkdirSync(types, { recursive: true });
      fileSystem.writeFileSync(
        join(types, "package.json"),
        '{"name":"@types/node","version":"1.0.0","types":"index.d.ts"}',
      );
      fileSystem.writeFileSync(
        join(types, "index.d.ts"),
        'declare namespace NodeJS {\n  type UncaughtExceptionOrigin = "uncaughtException" | "unhandledRejection";\n  interface Exit { origin: UncaughtExceptionOrigin }\n}\n',
      );
      write(
        "names.ts",
        'export type Origin = NodeJS.UncaughtExceptionOrigin;\nexport interface Report extends NodeJS.Exit { isLast: boolean }\nexport type Choice = "exit" extends Origin ? "none" : "none" | "unhandledRejection";\n',
      );
      write(
        name,
        name === "entry.js"
          ? `let last = "";\n/** @param {${type}} origin */\nexport const set = (origin) => { last = ${value}; };\nexport const isShort = () => !last.includes("unhandledRejection");\n`
          : `import type { Choice, Origin, Report } from "./names.ts";\nlet last = "";\nexport const set = (origin: ${type}) => { last = ${value}; };\nexport const isShort = () => !last.includes("unhandledRejection");\n`,
      );
      const result = runCli(directory, [name]);
      expect(result.stdout).toContain("Error: Invariant isShort is violated.");
      expect(result.status).toBe(12);
    },
  );

  it.each(["next file", "restarted file"])(
    "reads an import that changed while a group runs (%s)",
    async (scope) => {
      const directory = copyFixtures("passing");
      fileSystem.writeFileSync(join(directory, "package.json"), '{"type":"module"}');
      const level = join(directory, "level.ts");
      const first = join(directory, "first.ts");
      const late = scope === "next file" ? join(directory, "late.ts") : first;
      for (const path of new Set([first, late])) {
        fileSystem.writeFileSync(
          path,
          'import type { Level } from "./level.ts";\nlet last = 0;\nexport const set = (level: Level) => { last = level; };\nexport const isKnown = () => last < 3;\n',
        );
      }
      const compile = async (path: string) => {
        const compiled = await compileTypeScriptFile(path);
        return [compiled.source, compiled.config, compiled.loadModule("ProgramCode")];
      };
      fileSystem.writeFileSync(level, "export type Level = 1 | 2;\n");
      const grouped = await shareParsedFiles(async () => {
        await compile(first);
        fileSystem.writeFileSync(level, "export type Level = 1 | 2 | 3;\n");
        return compile(late);
      });
      expect(grouped).toEqual(await compile(late));
    },
  );

  it.each([3, 4])("checks the imported total against %i as Node does", (expected) => {
    const entry = writeModel(expected);
    fileSystem.writeFileSync(
      join(entry.directory, "probe.mjs"),
      'import { isTotal } from "./main.ts";\nconsole.log(isTotal());\n',
    );
    const node = runNode(entry.directory, "probe.mjs");
    expect(node.status).toBe(0);
    expect(node.stdout.trim()).toBe(String(expected === 3));
    const result = runCli(entry.directory, ["main.ts"]);
    const isSatisfied = node.stdout.trim() === "true";
    expect(result.status).toBe(isSatisfied ? 0 : 12);
    expect(result.stdout).toContain(
      isSatisfied
        ? "No error has been found"
        : "Error: Invariant isTotal is violated by the initial state:",
    );
  });

  it.each([
    ["[1]", 0],
    ["[]", 10],
  ])(
    "checks a CommonJS file that gives an object an iterator over %s as Node does",
    (values, status) => {
      const directory = copyFixtures("passing");
      fileSystem.writeFileSync(join(directory, "package.json"), '{"type":"commonjs"}');
      fileSystem.writeFileSync(
        join(directory, "tsconfig.json"),
        '{"compilerOptions":{"strict":true,"allowJs":true,"checkJs":true},"include":["list.js"]}',
      );
      fileSystem.writeFileSync(
        join(directory, "list.js"),
        `const list = {};
list[Symbol.iterator] = function () {
  return ${values}[Symbol.iterator]();
};
/** @param {boolean} isLong */
exports.getFirst = (isLong) => [...list][0].toFixed(isLong ? 1 : 0);
`,
      );
      fileSystem.writeFileSync(
        join(directory, "probe.js"),
        'const { getFirst } = require("./list.js");\ngetFirst(false);\ngetFirst(true);\n',
      );
      const node = runNode(directory, "probe.js");
      const message = /TypeError: [^\n]*/.exec(node.stderr)?.[0];
      expect(node.status).toBe(status === 0 ? 0 : 1);
      const result = runCli(directory, ["list.js"]);
      expect(result.status).toBe(status);
      expect(result.stdout).toContain(
        message === undefined ? "No error has been found" : `getFirst throws: ${message}`,
      );
    },
  );

  it("checks a CommonJS file that has a line of slashes after an array", () => {
    const directory = copyFixtures("passing");
    fileSystem.writeFileSync(join(directory, "package.json"), '{"type":"commonjs"}');
    fileSystem.writeFileSync(
      join(directory, "tsconfig.json"),
      '{"compilerOptions":{"strict":true,"allowJs":true,"checkJs":true},"include":["digits.js"]}',
    );
    fileSystem.writeFileSync(
      join(directory, "digits.js"),
      `const digits = [1, 2]
${"/".repeat(46)}
/** @param {boolean} isLong */
exports.getFirst = (isLong) => digits[0].toFixed(isLong ? 1 : 0);
`,
    );
    const result = runCli(directory, ["digits.js"]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("No error has been found");
  });

  it("lists the project's files once for all of the program's files", () => {
    const names = ["one", "two", "three"];
    const source = `${names.map((name) => `import { ${name} } from "./${name}.ts";`).join("\n")}\nexport const total = ${names.join(" + ")};\n`;
    const memory = createMemorySystem(
      new Map<string, string>([
        ["tsconfig.json", JSON.stringify({ compilerOptions: { strict: true }, include: ["*.ts"] })],
        ...names.map((name, index): [string, string] => [
          `${name}.ts`,
          `export const ${name}: number = ${index + 1};\n`,
        ]),
      ]),
      { fileName: "main.ts", source },
    );
    let listings = 0;
    const system = {
      ...memory,
      readDirectory: (...parameters: Parameters<typeof memory.readDirectory>) => {
        listings++;
        return memory.readDirectory(...parameters);
      },
    };
    compileToJsTla(source, "main.ts", runtime, { isModule: true, system });
    expect(listings).toBe(1);
  });

  it("compiles two programs at once whose files share a path as it compiles each alone", async () => {
    const source =
      'import type { Level } from "./level.ts";\nlet total = 0;\nexport const add = (level: Level) => { if (total < 5) total += level; };\nexport const isSmall = () => total < 9;\n';
    const compileWith = async (levels: string) => {
      const spec = await compile({
        source,
        fileName: "/virtual/main.ts",
        files: new Map([["/virtual/level.ts", `export type Level = ${levels};\n`]]),
      });
      return [spec.source, spec.config, spec.loadModule("ProgramCode")];
    };
    const alone = [await compileWith("1 | 2"), await compileWith("1 | 2 | 3")];
    expect(alone[0]).not.toEqual(alone[1]);
    expect(await Promise.all([compileWith("1 | 2"), compileWith("1 | 2 | 3")])).toEqual(alone);
  });

  it("parses an import once for a compile, and again where its text changes", () => {
    const entry = writeModel(3);
    const library = join(entry.directory, "library.ts");
    const system = getHostSystem();
    const getLibraryFile = () =>
      createProgram(entry.source, entry.path, undefined, system).sourceFiles.find(
        (file) => file.fileName === library,
      );
    const first = getLibraryFile();
    expect(first).toBeDefined();
    expect(getLibraryFile()).toBe(first);
    const text = `${fileSystem.readFileSync(library, "utf8")}export const isNew = true;\n`;
    fileSystem.writeFileSync(library, text);
    expect(getLibraryFile()?.text).toBe(text);
  });

  it("reads an import's names as Node does where its project targets es5", async () => {
    const compileWith = async (target: string) => {
      const spec = await compile({
        source:
          'import { limit } from "./library.ts";\nlet total = 0;\nexport const add = () => { total = 1; };\nexport const isSmall = () => total < limit;\n',
        fileName: "/virtual/main.ts",
        files: new Map([
          ["/virtual/package.json", '{"type":"module"}'],
          [
            "/virtual/tsconfig.json",
            `{"compilerOptions":{"target":"${target}","module":"nodenext","ignoreDeprecations":"6.0"}}`,
          ],
          ["/virtual/library.ts", "const \u{20BB7} = 2;\nexport const limit = \u{20BB7};\n"],
        ]),
      });
      return spec.loadModule("ProgramCode");
    };
    expect(await compileWith("es5")).toBe(await compileWith("es2022"));
  });

  it("checks an import whose name es5 didn't allow in a project that targets es5", () => {
    const directory = copyFixtures("passing");
    const write = (file: string, text: string) =>
      fileSystem.writeFileSync(join(directory, file), text);
    write("package.json", '{"type":"module"}');
    write(
      "tsconfig.json",
      '{"compilerOptions":{"target":"es5","module":"nodenext","ignoreDeprecations":"6.0","allowImportingTsExtensions":true,"noEmit":true}}',
    );
    write("library.ts", "const \u{20BB7} = 2;\nexport const limit = \u{20BB7};\n");
    write(
      "main.ts",
      'import { limit } from "./library.ts";\nlet total = 0;\nexport const add = () => { total = 1; };\nexport const isSmall = () => total < limit;\n',
    );
    expect(runNode(directory, "main.ts").status).toBe(0);
    expect(runCli(directory, ["main.ts"]).status).toBe(0);
  });

  it("keeps no parse of a JavaScript file", () => {
    const entry = writeModel(3);
    const library = join(entry.directory, "script.js");
    fileSystem.writeFileSync(library, "export const total = () => 3;\n");
    const system = getHostSystem();
    const source = entry.source.replace("./library.ts", "./script.js");
    const program = createProgram(source, entry.path, undefined, system);
    expect(program.sourceFiles.map((file) => file.fileName)).toContain(library);
    expect([...system.parsedFiles.keys()]).toContain(entry.path);
    expect([...system.parsedFiles.keys()]).not.toContain(library);
  });

  it("keeps no parsed file once a model is compiled", () => {
    const entry = writeModel(3);
    const system = getHostSystem();
    compileModelToJsTla(entry.source, entry.path, runtime, { system });
    expect(system.parsedFiles.size).toBe(0);
  });
});
