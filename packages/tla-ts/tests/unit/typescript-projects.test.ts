import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import { compileToJsTla } from "../../src/typescript/spec/compile";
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
});
