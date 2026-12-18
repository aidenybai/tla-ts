import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import { check } from "../../src/parallel";
import { compileToJsTla } from "../../src/typescript/spec/compile";
import { compileModelToJsTla } from "../../src/typescript/spec/model";
import { prepareRuntime } from "../../src/typescript/spec/prepare";
import { createMemorySystem } from "../../src/typescript/system";

describe("a check of a program in a tsconfig.json project", () => {
  let runtime: ReturnType<typeof prepareRuntime>;

  beforeAll(() => {
    runtime = prepareRuntime(join(import.meta.dirname, "../../ecmascript"));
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
