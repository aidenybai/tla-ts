import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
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
});
