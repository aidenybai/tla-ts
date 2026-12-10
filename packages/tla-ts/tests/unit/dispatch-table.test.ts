import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vite-plus/test";
import type { Expression } from "../../src/ast";
import { compileTypeScriptFile } from "../../src/cli/typescript";
import { getJsTlaRuntime } from "../../src/compile";
import type { DispatchTable } from "../../src/step-engine/dispatch-table";
import type { PreparedModule } from "../../src/tlc/order";
import { encodeWorkerModules, readWorkerProgram } from "../../src/typescript/spec/worker-program";

const SOURCE = `import { scale } from "./scale.ts";
function* count(limit: number) {
  for (let index = 0; index < limit; index++) yield index;
}
function* pairs(limit: number) {
  for (const value of count(limit)) yield [value, value * 2];
}
function twice(n: number) {
  return n * 2;
}
function thrice(n: number) {
  let total = 0;
  while (total < n * 3) total += n;
  return total;
}
const sum = (limit: number) => {
  let total = 0;
  for (const value of count(limit)) total += value;
  for (const pair of pairs(limit)) total += pair[1];
  return total;
};
let state = 0;
export const step = (n: 0 | 1) => {
  state = (state + sum(3 + n) + twice(n) + thrice(n) + scale(n)) % 7;
  return state;
};
`;

const directory = mkdtempSync(join(tmpdir(), "tla-ts-dispatch-"));
const EXAMPLE = join(directory, "spec.ts");
writeFileSync(EXAMPLE, SOURCE);
writeFileSync(join(directory, "scale.ts"), "export const scale = (n: number) => n * 4;\n");

afterAll(() => rmSync(directory, { recursive: true, force: true }));

const getTablePath = (table: DispatchTable, id: number) => {
  const path: Expression[] = [];
  for (let index = table.armParents[id - 1]; index >= 0; index = table.ifParents[index]) {
    path.unshift(table.ifs[index]);
  }
  return path;
};

const getTreeWalk = (body: Expression, id: number) => {
  const path: Expression[] = [];
  let expression = body;
  while (expression.kind === "If") {
    path.push(expression);
    const condition = expression.condition;
    const bound = condition.kind === "Apply" ? condition.args[1] : undefined;
    expression =
      bound?.kind === "Number" && id <= bound.value
        ? expression.consequent
        : expression.alternative;
  }
  return { path, arm: expression };
};

const getDrifts = (prepared: PreparedModule | undefined) => {
  const drifts: string[] = [];
  for (const [name, table] of prepared?.dispatches ?? []) {
    const definition = prepared?.module.definitions.find((item) => item.name === name);
    if (definition?.kind !== "Operator") {
      drifts.push(`${name} has no definition`);
      continue;
    }
    for (let id = 1; id <= table.arms.length; id++) {
      const walk = getTreeWalk(definition.body, id);
      const path = getTablePath(table, id);
      const isSame =
        table.arms[id - 1] === walk.arm &&
        path.length === walk.path.length &&
        path.every((node, position) => node === walk.path[position]);
      if (!isSame) drifts.push(`${name} ${id}`);
    }
  }
  return drifts;
};

const getProgramCode = (modules: readonly PreparedModule[]) =>
  modules.find((module) => module.name === "ProgramCode");

const getTables = (prepared: PreparedModule | undefined) => {
  const tables: (string | number)[][] = [];
  for (const [name, table] of prepared?.dispatches ?? []) {
    tables.push([name, table.id.kind, table.arms.length]);
  }
  return tables;
};

describe("a program's dispatch tables", () => {
  it("hold each id's arm and the IF nodes its dispatch tree takes to it", async () => {
    const compiled = await compileTypeScriptFile(EXAMPLE);
    const prepared = getProgramCode(compiled.preparedModules);
    expect(getTables(prepared)).toEqual([
      ["ProgramInstantiateCode", "Param", 4],
      ["ProgramCallCode", "Param", 7],
      ["ProgramRunBody", "Field", 4],
      ["ProgramLoopIteration", "Field", 5],
      ["ProgramModuleDeclarations", "Field", 2],
    ]);
    expect(getDrifts(prepared)).toEqual([]);
  });

  it("hold the same arms and paths in a check's worker", async () => {
    const compiled = await compileTypeScriptFile(EXAMPLE);
    const written = structuredClone(encodeWorkerModules(compiled.preparedModules)());
    const prepared = getProgramCode(readWorkerProgram(written, await getJsTlaRuntime()));
    expect(getTables(prepared)).toEqual(getTables(getProgramCode(compiled.preparedModules)));
    expect(getDrifts(prepared)).toEqual([]);
  });
});
