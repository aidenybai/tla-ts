import { expect, it } from "vite-plus/test";
import { TlaHeapBudgetError } from "../../src/errors";
import { natives } from "../../src/js-tla-native";
import { createRecord } from "../../src/values";

const MADE = createRecord([["v", "made"]]);

const getOverrides = (maxHeapObjects: number | undefined) =>
  natives.getOverrides("ESRuntime", () => MADE, [], maxHeapObjects) ?? [];

const getHeap = (size: number) => createRecord([["size", size]]);

const allocate = (name: string, objects: number, environments: number) => {
  const state = createRecord([
    ["objs", getHeap(objects)],
    ["envs", getHeap(environments)],
  ]);
  return getOverrides(5)
    .find((operator) => operator.name === name)
    ?.evaluate([state, MADE], undefined);
};

it("overrides the operators that make objects and environments only for a check with a heap budget", () => {
  const plain = getOverrides(undefined).map((operator) => operator.name);
  const budgeted = getOverrides(5).map((operator) => operator.name);
  expect(budgeted.filter((name) => !plain.includes(name))).toEqual(["Alloc", "AllocEnv"]);
});

it.each(["Alloc", "AllocEnv"])("lets %s fill the budget and stops the next one", (name) => {
  expect(allocate(name, 3, 1)).toBe(MADE);
  expect(() => allocate(name, 3, 2)).toThrow(new TlaHeapBudgetError(5));
});
