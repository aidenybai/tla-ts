import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { canNameBinding, getBindingNames } from "../../src/typescript/spec/eval-code";
import { parseFile } from "../../src/typescript/program";
import { createRecord, createTuple } from "../../src/values";
import { DIST_CLI } from "./cli-harness";
import { copyFixtures } from "./typescript-cli-harness";

const GROW = `let count = 0;
export const grow = () => {
  if (count < 2) count += 1;
};
`;

const FUNCTIONS = [
  ["Function", "Function"],
  ["a constructor property", "([] as any).filter.constructor"],
  ["a joined name", '([] as any)["filter"]["constr" + "uctor"]'],
  [
    "a pattern",
    '((made: any) => { const { ["constr" + "uctor"]: found } = made; return found; })(() => 1)',
  ],
];

const runModel = (program: string, environment = {}) => {
  const directory = copyFixtures("passing");
  writeFileSync(join(directory, "model.ts"), program);
  const run = (args: string[]) =>
    spawnSync(process.execPath, args, {
      cwd: directory,
      encoding: "utf8",
      env: { ...process.env, ...environment },
    });
  const node = run([
    "--input-type=module",
    "-e",
    'const model = await import("./model.ts"); model.check(); model.grow(); model.grow(); model.check();',
  ]);
  const result = run([DIST_CLI, "model.ts"]);
  return { node: node.status, error: node.stderr, status: result.status, output: result.stdout };
};

describe("code that a module builds from text", () => {
  it.each(FUNCTIONS)("doesn't see the module's variables through %s", (_name, build) => {
    const code = 'return typeof count === "number" ? undefined.x : 1';
    const run = runModel(
      `${GROW}export const check = () => count + ${build}(${JSON.stringify(code)})();\n`,
    );
    expect(run).toMatchObject({ node: 0, status: 0 });
  });

  it.each(FUNCTIONS)("throws where it names a module's variable through %s", (_name, build) => {
    const run = runModel(`${GROW}export const check = () => count + ${build}("return count")();\n`);
    expect(run).toMatchObject({ node: 1, status: 14 });
    expect(run.error).toContain("ReferenceError: count is not defined");
    expect(run.output).toContain("count is not defined");
  });

  it.each(FUNCTIONS)("doesn't write the module's variables through %s", (_name, build) => {
    const run = runModel(`let count = 0;
export const grow = () => {
  if (count < 2) count += 1;
  ${build}("count = 7")();
};
export const check = () => (count === 7 ? (undefined as any).x : count);
`);
    expect(run).toMatchObject({ node: 0, status: 0 });
  });

  it("keeps the part of the environment that the check learned first", () => {
    const code = 'return typeof count === "number" ? undefined.x : 1';
    const run = runModel(
      `${GROW}const name = ["BUILT", "CODE"].join("_");
export const check = () =>
  (process.env[name] === "on" ? count : (undefined as any).x) +
  ([] as any).filter.constructor(${JSON.stringify(code)})();
`,
      { BUILT_CODE: "on" },
    );
    expect(run).toMatchObject({ node: 0, status: 0 });
  });

  it("finds the variables where a later piece of built code names them", () => {
    const run =
      runModel(`${GROW}const build = (code: string) => ([] as any).filter.constructor(code)();
export const check = () => build("return 1") + count + build("return count");
`);
    expect(run).toMatchObject({ node: 1, status: 14 });
    expect(run.output).toContain("count is not defined");
  });

  it("finds a global that other built code sets", () => {
    const run =
      runModel(`${GROW}const build = (code: string) => ([] as any).filter.constructor(code)();
export const check = () => {
  build("zed = 1");
  return build("return zed") === 1 ? count : (undefined as any).x;
};
`);
    expect(run).toMatchObject({ node: 0, status: 0 });
  });

  it.each(["globalThis", "(global as any)"])("doesn't see the module's var on %s", (root) => {
    const run = runModel(`${GROW}var held = 0;
export const check = () =>
  ([] as any).filter.constructor("target", "return target[['he', 'ld'].join('')]")(${root}) === undefined
    ? count
    : (undefined as any).x;
`);
    expect(run).toMatchObject({ node: 0, status: 0 });
  });

  it.each([
    [
      "an async function",
      "(async () => 1) as any",
      '("return 1")()',
      "typeof built.then",
      "function",
    ],
    ["a generator", "(function* () {}) as any", '("yield 1")()', "typeof built.next", "function"],
    [
      "an object that names a method so",
      "{ constructor: (text: string) => text.length }",
      '("return (")',
      "built",
      8,
    ],
  ])("calls the constructor of %s", (_name, owner, call, read, expected) => {
    const run = runModel(`${GROW}const owner = ${owner};
export const check = () => {
  const built = owner.constructor${call};
  return ${read} === ${JSON.stringify(expected)} ? count : (undefined as any).x;
};
`);
    expect(run).toMatchObject({ node: 0, status: 0 });
  });

  it("finds a function of the module missing from the global object", () => {
    const run = runModel(`${GROW}export const check = () => {
  const root = ([] as any).filter.constructor("return this")();
  return root[["hel", "per"].join("")] === undefined ? count : (undefined as any).x;
};
export function helper() {
  return 1;
}
`);
    expect(run).toMatchObject({ node: 0, status: 0 });
  });
});

describe("the built code that may name a binding of its module", () => {
  const NAMES = getBindingNames(
    parseFile(
      "model.ts",
      `let count = 0;
const { first, second: [third] } = { first: 1, second: [2] };
class Box {}
function helper() {}
for (var index = 0; index < 2; index++) helper();
const check = (size: number) => count + ([] as any).filter.constructor("left", "return left")(size);`,
    ),
  );
  const getUnits = (text: string) =>
    createTuple(Array.from({ length: text.length }, (_unit, index) => text.charCodeAt(index)));
  const getKey = (params: string, body: string) =>
    createRecord([
      ["goal", "normal"],
      ["params", getUnits(params)],
      ["body", getUnits(body)],
    ]);

  it.each([
    ["a binding", "", "return count", true],
    ["a parameter with the name of a binding", "count", "return count", true],
    ["an escaped name", "", "return c\\u006funt", true],
    ["the global object", "", "return this", true],
    ["more built code", "", "return Function('return count')()", true],
    ["a name in a pattern", "", "return third", true],
    ["a class", "", "return new Box()", true],
    ["a function", "", "return helper()", true],
    ["a var in a loop", "", "return index", true],
    ["a name that the module has only in the built code", "left", "return left", false],
    ["only the words that JavaScript reserves", "", "const made = 1; return made", false],
  ])("counts %s", (_name, params, body, isNaming) => {
    expect(canNameBinding(getKey(params, body), NAMES)).toBe(isNaming);
  });
});
