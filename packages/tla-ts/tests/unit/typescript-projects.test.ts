import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import { fileSystem } from "../../src/file-system";
import { check } from "../../src/parallel";
import { getRunProgram, getRunSourceFile, shareParsedFiles } from "../../src/typescript/program";
import { compileToJsTla } from "../../src/typescript/spec/compile";
import { compileModelToJsTla } from "../../src/typescript/spec/model";
import { prepareRuntime } from "../../src/typescript/spec/prepare";
import { createMemorySystem } from "../../src/typescript/system";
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

  it("finds the symmetry of a type whose values a Set holds", async () => {
    const source = `type Proc = "p1" | "p2";\nlet busy = new Set<Proc>();\nexport const start = (proc: Proc) => {\n  busy.add(proc);\n};\n`;
    const system = createMemorySystem(
      new Map([
        ["tsconfig.json", JSON.stringify({ compilerOptions: { strict: true }, include: ["*.ts"] })],
      ]),
      { fileName: "busy.ts", source },
    );
    const compiled = compileModelToJsTla(source, "busy.ts", runtime, { isStrict: true, system });
    if (compiled.isScript) throw new Error("expected busy.ts to be a model");
    const result = await check({ ...compiled, workers: 1, onPrint: () => undefined });
    expect(result.distinctStates).toBe(3);
  });
});
