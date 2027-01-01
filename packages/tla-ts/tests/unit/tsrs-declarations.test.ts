import ts from "@typescript/typescript6";
import { describe, expect, it } from "vite-plus/test";
import { typescript6 } from "./typescript-6";

const COMPILERS = [
  ["TypeScript 6", typescript6],
  ["tsrs", ts],
] as const;

const find = <Found extends ts.Node>(
  compiler: typeof ts,
  path: string,
  source: string,
  isWanted: (node: ts.Node) => node is Found,
) => {
  const file = compiler.createSourceFile(path, source, compiler.ScriptTarget.ESNext, true);
  const found: Found[] = [];
  const visit = (node: ts.Node) => {
    if (isWanted(node)) found.push(node);
    compiler.forEachChild(node, visit);
  };
  visit(file);
  return found;
};

describe.each(COMPILERS)("the declarations that %s reads", (_name, compiler) => {
  it.each([
    ["a declaration", "/** @returns {1} */\nfunction read() {}\n"],
    ["a variable", "/** @returns {1} */\nconst read = function () {};\n"],
    ["an assignment", "/** @returns {1} */\nexports.read = function () {};\n"],
    ["a property", "const made = {\n  /** @returns {1} */\n  read: function () {},\n};\n"],
    ["a function type", "/** @type {() => 1} */\nconst read = function () {};\n"],
    ["a call signature", "/** @type {{ (): 1 }} */\nconst read = function () {};\n"],
  ])("find the return type that JSDoc gives a function in %s", (_place, source) => {
    const isFunction = (node: ts.Node) =>
      compiler.isFunctionExpression(node) || compiler.isFunctionDeclaration(node);
    const [found] = find(
      compiler,
      "/model/read.js",
      source,
      (node): node is ts.FunctionExpression | ts.FunctionDeclaration => isFunction(node),
    );
    expect(compiler.getJSDocReturnType(found)?.getText()).toBe("1");
  });

  it("find the type that JSDoc gives a parameter of an assigned function", () => {
    const [first, second] = find(
      compiler,
      "/model/read.js",
      "/**\n * @param {1} left\n * @param {2} right\n */\nexports.read = (left, right) => {};\n",
      compiler.isParameter,
    );
    expect(compiler.getJSDocType(first)?.getText()).toBe("1");
    expect(compiler.getJSDocType(second)?.getText()).toBe("2");
  });

  it("give a class member the modifiers that JSDoc writes", () => {
    const source = "class Box {\n  /** @private */\n  size = 1;\n}\n";
    const getFlags = (path: string) =>
      compiler.getCombinedModifierFlags(
        find(compiler, path, source, compiler.isPropertyDeclaration)[0],
      ) & compiler.ModifierFlags.Private;
    expect(getFlags("/model/box.js")).toBe(compiler.ModifierFlags.Private);
    expect(getFlags("/model/box.ts")).toBe(0);
  });

  it("tell a parameter that declares a field", () => {
    const parameters = find(
      compiler,
      "/model/box.ts",
      "class Box {\n  constructor(readonly size: number, plain: number) {}\n  read(size: number) {}\n}\n",
      compiler.isParameter,
    );
    expect(
      parameters.map((parameter) =>
        compiler.isParameterPropertyDeclaration(parameter, parameter.parent),
      ),
    ).toEqual([true, false, false]);
  });
});

describe("the options that TypeScript 7 removed", () => {
  const SOURCE = `import made from "made";
import * as all from "all";
import { one } from "one";
export * from "every";
export { default as other } from "other";
console.log(made, all, one, import("late"));
`;

  it.each([
    ["esModuleInterop", { esModuleInterop: false }],
    ["alwaysStrict", { alwaysStrict: false }],
    ["downlevelIteration", { downlevelIteration: true }],
    ["moduleResolution", { moduleResolution: ts.ModuleResolutionKind.Node10 }],
    ["baseUrl", { baseUrl: "/model" }],
  ])("write the code that TypeScript 6 writes for %s", (_name, options) => {
    const [expected, written] = [typescript6, ts].map(
      (compiler) =>
        compiler.transpileModule(SOURCE, {
          fileName: "main.ts",
          compilerOptions: {
            module: compiler.ModuleKind.CommonJS,
            target: compiler.ScriptTarget.ES2022,
            esModuleInterop: true,
            ...options,
          },
        }).outputText,
    );
    expect(written).toBe(expected);
  });
});

it.each([
  ["a program", {}, "const size: number = 1;\n"],
  ["JSX", { jsx: ts.JsxEmit.Preserve }, "const view: unknown = <p />;\n"],
])("writes the code of %s without a file name", (_name, compilerOptions, source) => {
  const [expected, written] = [typescript6, ts].map(
    (compiler) =>
      compiler.transpileModule(source, {
        compilerOptions: { target: ts.ScriptTarget.ES2022, ...compilerOptions },
      }).outputText,
  );
  expect(written).toBe(expected);
});
