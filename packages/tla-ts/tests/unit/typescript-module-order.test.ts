import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import { compileToJsTla } from "../../src/typescript/spec/compile";
import {
  checkModuleKeys,
  getModuleBlocks,
  getModuleKeys,
} from "../../src/typescript/spec/module-order";
import { prepareRuntime } from "../../src/typescript/spec/prepare";
import { createMemorySystem } from "../../src/typescript/system";

const system = createMemorySystem(new Map([["package.json", JSON.stringify({ name: "shop" })]]), {
  fileName: "main.ts",
  source: "",
});

const getOrder = (imports: Record<string, string[]>) => {
  const paths = Object.keys(imports);
  const files = paths.map((path) => ({
    path: `/${path}.ts`,
    targets: new Map(imports[path].map((target) => [target, paths.indexOf(target) + 1])),
  }));
  return getModuleBlocks(files, getModuleKeys(files, system)).map((block) =>
    block.map((file) => paths[file]),
  );
};

describe("order a program's modules the same way in every program", () => {
  it("puts a module's imports before it whichever entry loads it", () => {
    const cart = getOrder({
      cart: ["price", "tax", "format"],
      price: ["format"],
      tax: ["price"],
      format: [],
    });
    const receipt = getOrder({ receipt: ["tax", "format"], tax: ["price"], format: [], price: [] });
    const shared = ["price", "tax", "format"];
    expect(cart.flat().filter((name) => shared.includes(name))).toEqual(
      receipt.flat().filter((name) => shared.includes(name)),
    );
    expect(cart.flat().indexOf("format")).toBeLessThan(cart.flat().indexOf("price"));
    expect(cart.flat().indexOf("price")).toBeLessThan(cart.flat().indexOf("tax"));
    expect(cart.flat().at(-1)).toBe("cart");
  });

  it("gives modules that import each other one block", () => {
    expect(getOrder({ main: ["even"], even: ["odd"], odd: ["even"] })).toEqual([
      expect.arrayContaining(["even", "odd"]),
      ["main"],
    ]);
  });

  it("tells apart two installed copies of one package", () => {
    const copies = ["react@19.2.5", "react@19.2.5_types"].map((folder) => ({
      path: `/app/node_modules/.pnpm/${folder}/node_modules/react/index.js`,
      targets: new Map<string, number>(),
    }));
    expect(getModuleBlocks(copies, getModuleKeys(copies, system)).flat().toSorted()).toEqual([
      0, 1,
    ]);
  });

  it("stops where two modules hash to one key", () => {
    expect(() =>
      checkModuleKeys(
        new Map([
          ["/src/cart.ts", "0a1b2c3d"],
          ["/src/tax.ts", "0a1b2c3d"],
        ]),
      ),
    ).toThrow(
      "tla-ts can't tell the modules /src/cart.ts and /src/tax.ts apart, as both hash to the module key 0a1b2c3d",
    );
  });
});

describe("name a module's definitions the same way in every program", () => {
  let runtime: ReturnType<typeof prepareRuntime>;

  beforeAll(() => {
    runtime = prepareRuntime(join(import.meta.dirname, "../../ecmascript"));
  });

  const files = new Map([
    [
      "tax.ts",
      'import { round } from "./format.ts";\nexport const tax = (price: number) => round(price * 0.2);\n',
    ],
    ["format.ts", "export const round = (value: number) => `€${Math.round(value)}`;\n"],
    ["extra.ts", "export const extra = (value: number) => [value, `${value}`];\n"],
  ]);

  const getModuleNames = (source: string) => {
    const programSystem = createMemorySystem(files, { fileName: "main.ts", source });
    const code =
      compileToJsTla(source, "main.ts", runtime, {
        isModule: true,
        system: programSystem,
      }).loadModule("ProgramCode") ?? "";
    const sources = code.matchAll(/^SourceText(\w+) == ((?:StringUnits|HexUnits)\(".+"\))$/gm);
    return new Map(
      [...sources].map((match) => [
        match[2],
        [...code.matchAll(new RegExp(`^\\w+?${match[1]}(?:_\\d+)? ==`, "gm"))].map(
          (definition) => definition[0],
        ),
      ]),
    );
  };

  it("keeps a module's names when the program adds a file", () => {
    const names = getModuleNames('import { tax } from "./tax.ts";\nconsole.log(tax(10));\n');
    const grown = getModuleNames(
      'import { extra } from "./extra.ts";\nimport { tax } from "./tax.ts";\nconsole.log(tax(10), extra(1));\n',
    );
    expect(names.size).toBe(2);
    expect(new Map([...grown].filter((entry) => names.has(entry[0])))).toEqual(names);
  });
});
