import { dirname, join } from "node:path";
import ts from "@typescript/typescript6";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import { compileTypeScriptFile } from "../../src/cli/typescript";
import { compile } from "../../src/compile";
import { TlaTypeScriptError } from "../../src/errors";
import { fileSystem } from "../../src/file-system";
import {
  createCallerProgram,
  createProgram,
  findCallerProgram,
  getRunProgram,
  getRunSourceFile,
  getTypeScriptFunction,
  shareParsedFiles,
} from "../../src/typescript/program";
import { compileToJsTla } from "../../src/typescript/spec/compile";
import { frameModel } from "../../src/typescript/spec/frame";
import { compileModelToJsTla } from "../../src/typescript/spec/model";
import { prepareRuntime } from "../../src/typescript/spec/prepare";
import { createMemorySystem, getHostSystem } from "../../src/typescript/system";
import { copyFixtures, runCli, runNode, writeCallers } from "./typescript-cli-harness";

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

  it.each([
    ["a member", "() => Error.stackTraceLimit", "ReturnType<typeof read>", "limit"],
    ["a key", '() => Error["stackTraceLimit"]', "ReturnType<typeof read>", "limit"],
    [
      "a pattern",
      "() => { const { stackTraceLimit } = Error; return stackTraceLimit; }",
      "ReturnType<typeof read>",
      "limit",
    ],
    [
      "a parameter's pattern",
      "({ stackTraceLimit } = Error) => stackTraceLimit",
      "ReturnType<typeof read>",
      "limit",
    ],
    ["a field", "() => Error.stackTraceLimit", "{ size: ReturnType<typeof read> }", "limit.size"],
  ])(
    "lists the values of a built-in's member that a package in types adds, read as %s",
    (_name, read, type, value) => {
      const directory = copyFixtures("passing");
      const write = (file: string, text: string) =>
        fileSystem.writeFileSync(join(directory, file), text);
      write("package.json", '{"type":"module"}');
      write(
        "tsconfig.json",
        '{"compilerOptions":{"strict":true,"module":"nodenext","target":"esnext","allowImportingTsExtensions":true,"noEmit":true,"types":["node"]}}',
      );
      const types = join(directory, "node_modules/@types/node");
      fileSystem.mkdirSync(types, { recursive: true });
      fileSystem.writeFileSync(
        join(types, "package.json"),
        '{"name":"@types/node","version":"1.0.0","types":"index.d.ts"}',
      );
      fileSystem.writeFileSync(
        join(types, "index.d.ts"),
        "interface ErrorConstructor { stackTraceLimit: 0 | 10 }\n",
      );
      write("read.ts", `export const read = ${read};\n`);
      write(
        "entry.ts",
        `import type { read } from "./read.ts";\nlet last = 0;\nexport const set = (limit: ${type}) => { last = ${value}; };\nexport const isZero = () => last === 0;\n`,
      );
      const result = runCli(directory, ["entry.ts"]);
      expect(result.stdout).toContain("Error: Invariant isZero is violated.");
      expect(result.stdout).toContain("last = 10");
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

  describe("a program of the files that call an export", () => {
    const createCallers = (changedText?: string) => {
      const entry = writeModel(3);
      const write = (name: string, text: string) => {
        const path = join(entry.directory, name);
        fileSystem.writeFileSync(path, text);
        return { path, text };
      };
      const caller = write(
        "caller.ts",
        '/** @throws {TypeError} */\nimport { isTotal } from "./main.ts";\nisTotal();\n',
      );
      const script = write("script.cts", "const isTotal = 1;\n");
      const parsed = new Map<string, ts.SourceFile>();
      const program = findCallerProgram({
        entry: { path: entry.path, text: entry.source },
        candidates: [caller, script].map((candidate) => ({
          path: candidate.path,
          text: changedText ?? candidate.text,
        })),
        checkedFiles: [],
        isCaller: (file) => {
          parsed.set(file.fileName, file);
          return true;
        },
        system: getHostSystem(),
      });
      const files = [caller, script].map((candidate) => ({
        ...candidate,
        parsed: parsed.get(candidate.path),
        used: program?.getSourceFile(candidate.path),
      }));
      return { entry, program, files };
    };

    it("uses the parses that found the callers", () => {
      const created = createCallers();
      for (const file of created.files) expect(file.used).toBe(file.parsed);
      expect(created.program?.getSyntacticDiagnostics()).toEqual([]);
    });

    it("parses a caller as its program does", () => {
      const created = createCallers();
      const own = createCallerProgram(
        created.entry.source,
        created.entry.path,
        created.files.map((file) => file.path),
      );
      const describeFile = (file: ts.SourceFile | undefined) => {
        const nodes: unknown[] = [];
        const visit = (node: ts.Node) => {
          nodes.push([
            node.kind,
            node.pos,
            node.end,
            node.flags,
            ts.getJSDocCommentsAndTags(node).length,
          ]);
          ts.forEachChild(node, visit);
        };
        if (file !== undefined) visit(file);
        return {
          nodes,
          languageVersion: file?.languageVersion,
          languageVariant: file?.languageVariant,
          impliedNodeFormat: file?.impliedNodeFormat,
          isModule: file !== undefined && ts.isExternalModule(file),
        };
      };
      for (const file of created.files) {
        const ownFile = own.getSourceFile(file.path);
        expect(ownFile).not.toBe(file.parsed);
        expect(describeFile(file.parsed)).toEqual(describeFile(ownFile));
      }
    });

    it("names a function that TypeScript lacks", () => {
      expect(() => getTypeScriptFunction("getMissing")).toThrow(TlaTypeScriptError);
    });

    it("reads only the files that call an export whose values it can't list", () => {
      const directory = copyFixtures("passing");
      const write = (name: string, text: string) => {
        const path = join(directory, name);
        fileSystem.writeFileSync(path, text);
        return { path, text };
      };
      write("package.json", '{"type":"module"}');
      const entry = write(
        "lib.ts",
        "export const pick = (value: any) => typeof value;\nexport const add = (left: number) => left + 1;\n",
      );
      const pick = write("pick.ts", 'import { pick } from "./lib.ts";\npick("a");\n');
      const add = write("add.ts", 'import { add } from "./lib.ts";\nadd(1);\n');
      writeCallers(directory, 'import { add } from "../lib.ts";\nadd(1);\n');
      const system = getHostSystem();
      const framed = frameModel(entry.text, entry.path, { system });
      expect(framed.kind === "framed" && framed.notes[0]).toContain("is any: pick.ts:2");
      expect([pick, add].map((file) => system.parsedFiles.has(file.path))).toEqual([true, false]);
    });

    describe("finds a call in a package that only another export's caller loads", () => {
      const NAMED = 'import { pick } from "../app/lib.ts";\npick("a");\n';
      const getSites = (files: Record<string, string>) => {
        const workspace = copyFixtures("passing");
        for (const name of ["app", "first", "second"]) {
          fileSystem.mkdirSync(join(workspace, name, "node_modules"), { recursive: true });
          fileSystem.writeFileSync(
            join(workspace, name, "package.json"),
            JSON.stringify({ name, type: "module", main: "./index.ts" }),
          );
        }
        fileSystem.symlinkSync("../../first", join(workspace, "app/node_modules/first"));
        fileSystem.symlinkSync("../../second", join(workspace, "first/node_modules/second"));
        const source =
          "export const pick = (value: any) => typeof value;\nexport const add = (left: number) => left + 1;\n";
        for (const [name, text] of Object.entries({ "app/lib.ts": source, ...files })) {
          fileSystem.writeFileSync(join(workspace, name), text);
        }
        writeCallers(join(workspace, "app"), 'import { add } from "../lib.ts";\nadd(1);\n');
        const framed = frameModel(source, join(workspace, "app/lib.ts"), {
          system: getHostSystem(),
        });
        const root = `${fileSystem.realpathSync(workspace)}/`;
        return framed.kind === "framed"
          ? /its parameter value is any: (.*)$/.exec(framed.notes[0])?.[1].replaceAll(root, "")
          : framed.kind;
      };
      const getStart = (statement: string) =>
        `import { add } from "./lib.ts";\n${statement}\nadd(1);\n`;

      it.each([
        ["an import", 'import "first";'],
        ["an import after a comment", 'import /* loads */ "first";'],
        ["an export", 'export * from "first";'],
        ["a dynamic import", 'await import("first");'],
        ["an import type", 'export type First = typeof import("first");'],
        ["a relative path", 'import "../first/index.ts";'],
        ["a reference", '/// <reference path="../first/index.ts" />'],
      ])("through %s", (_value, statement) => {
        const start = statement.startsWith("///")
          ? `${statement}\n${getStart("")}`
          : getStart(statement);
        expect(getSites({ "app/start.ts": start, "first/index.ts": NAMED })).toBe(
          "first/index.ts:2",
        );
      });

      it("through a required module", () => {
        expect(
          getSites({
            "app/start.cjs":
              'const { add } = require("./lib.ts");\nrequire("../first/index.ts");\nadd(1);\n',
            "first/index.ts": NAMED,
          }),
        ).toBe("first/index.ts:2");
      });

      it("through a second package", () => {
        expect(
          getSites({
            "app/start.ts": getStart('import "first";'),
            "first/index.ts": 'import "second";\n',
            "second/index.ts": NAMED,
          }),
        ).toBe("second/index.ts:2");
      });

      it("through a file that calls nothing", () => {
        expect(
          getSites({
            "app/start.ts": getStart('import "./setup.ts";'),
            "app/setup.ts": 'import "first";\n',
            "first/index.ts": NAMED,
          }),
        ).toBe("first/index.ts:2");
      });

      it.each([
        [
          "an import that renames it",
          'import { pick as read } from "../app/lib.ts";\nread("a");\n',
        ],
        ["a namespace", 'import * as app from "../app/lib.ts";\napp.pick("a");\n'],
      ])("by %s", (_value, text) => {
        expect(
          getSites({ "app/start.ts": getStart('import "first";'), "first/index.ts": text }),
        ).toBe("first/index.ts:2");
      });

      it("by a name that a package in between gives it", () => {
        expect(
          getSites({
            "app/start.ts": getStart('import "first";'),
            "first/index.ts": 'import { choose } from "second";\nchoose("a");\n',
            "second/index.ts": 'export { pick as choose } from "../app/lib.ts";\n',
          }),
        ).toBe("first/index.ts:2");
      });

      it("by a name that a declaration file gives it", () => {
        expect(
          getSites({
            "app/start.ts": getStart('import { choose } from "./names";\nchoose("a");'),
            "app/names.d.ts": 'export { pick as choose } from "./lib.ts";\n',
          }),
        ).toBe("start.ts:3");
      });

      it("through an object", () => {
        expect(
          getSites({
            "app/start.ts": getStart('import { helpers } from "first";\nhelpers.pick("a");'),
            "first/index.ts":
              'import { pick } from "../app/lib.ts";\nexport const helpers = { pick };\n',
          }),
        ).toBe("start.ts:3");
      });

      it.each([
        [
          "a declaration file",
          "names.d.ts",
          'export * from "./lib.ts";\nexport as namespace App;\n',
          "App.pick",
        ],
        [
          "declare global",
          "names.ts",
          'import * as lib from "./lib.ts";\ndeclare global {\n  namespace App {\n    export import pick = lib.pick;\n  }\n}\n',
          "App.pick",
        ],
        [
          "an assignment to globalThis",
          "names.js",
          'import { pick } from "./lib.ts";\nglobalThis.pick = pick;\n',
          "globalThis.pick",
        ],
        [
          "an assignment to a window object",
          "names.js",
          'import { pick } from "./lib.ts";\nwindow["App"] = {};\nwindow["App"].pick = pick;\n',
          "window.App.pick",
        ],
      ])("by a global name from %s", (_value, name, text, callee) => {
        expect(
          getSites({
            "app/start.ts": getStart(`import "./${name}";`),
            [`app/${name}`]: text,
            "app/call.js": `// lib.ts\n${callee}("a");\nexport {};\n`,
          }),
        ).toBe("call.js:2");
      });

      it("by a name that another file adds to a module", () => {
        expect(
          getSites({
            "app/start.ts": getStart('import "./names.ts";'),
            "app/tools.ts": "export const own = 1;\n",
            "app/names.ts":
              'import * as lib from "./lib.ts";\ndeclare module "./tools.ts" {\n  export import pick = lib.pick;\n}\n',
            "app/call.ts": '// lib.ts\nimport { pick } from "./tools.ts";\npick("a");\n',
          }),
        ).toBe("call.ts:3");
      });

      const getConfig = (paths: Record<string, string[]>, references: string[]) =>
        JSON.stringify({
          compilerOptions: {
            module: "esnext",
            moduleResolution: "bundler",
            allowImportingTsExtensions: true,
            noEmit: true,
            composite: references.length === 0,
            types: [],
            paths,
          },
          references: references.map((path) => ({ path })),
        });

      it("through a path of tsconfig.json", () => {
        expect(
          getSites({
            "app/tsconfig.json": getConfig({ "@first": ["../first/index.ts"] }, []),
            "app/start.ts": getStart('import "@first";'),
            "first/index.ts": NAMED,
          }),
        ).toBe("first/index.ts:2");
      });

      it("through a path of a referenced project", () => {
        expect(
          getSites({
            "app/tsconfig.json": getConfig({}, ["../first"]),
            "first/tsconfig.json": getConfig({ "@second": ["../second/index.ts"] }, []),
            "app/start.ts": getStart('import "first";'),
            "first/index.ts": 'import "@second";\n',
            "second/index.ts": NAMED,
          }),
        ).toBe("second/index.ts:2");
      });
    });

    it("parses a file again whose text on disk isn't the text that was searched", () => {
      for (const file of createCallers("export const isOld = true;\n").files) {
        expect(file.used).not.toBe(file.parsed);
        expect(file.used?.text).toBe(file.text);
      }
    });
  });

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
    const library = join(entry.directory, "plain.js");
    fileSystem.writeFileSync(library, "export const total = () => 3;\n");
    const system = getHostSystem();
    const source = entry.source.replace("./library.ts", "./plain.js");
    const program = createProgram(source, entry.path, undefined, system);
    expect(program.sourceFiles.map((file) => file.fileName)).toContain(library);
    expect([...system.parsedFiles.keys()]).toContain(entry.path);
    expect([...system.parsedFiles.keys()]).not.toContain(library);
  });

  it("reads a script next to TypeScript's own declarations as a program's module", () => {
    const entry = writeModel(3);
    const script = join(dirname(ts.getDefaultLibFilePath({})), "watchGuard.js");
    const source = `import "${script}";\n${entry.source}`;
    const program = createProgram(source, entry.path, undefined, getHostSystem());
    expect(program.sourceFiles.map((file) => file.fileName)).toContain(script);
  });

  it("keeps no parsed file once a model is compiled", () => {
    const entry = writeModel(3);
    const system = getHostSystem();
    compileModelToJsTla(entry.source, entry.path, runtime, { system });
    expect(system.parsedFiles.size).toBe(0);
  });
});
