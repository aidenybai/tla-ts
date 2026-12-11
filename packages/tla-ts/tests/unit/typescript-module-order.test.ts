import { describe, expect, it } from "vite-plus/test";
import {
  checkModuleKeys,
  getModuleBlocks,
  getModuleKeys,
} from "../../src/typescript/spec/module-order";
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
