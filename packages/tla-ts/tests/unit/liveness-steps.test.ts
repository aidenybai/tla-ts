import { describe, expect, it } from "vite-plus/test";
import type { Expression } from "../../src/ast";
import { createLiveGraph, getStepAtoms } from "../../src/liveness-checker";
import type { LiveAction, LiveEnabled, Solution } from "../../src/tableau";
import { TlaEvaluationError } from "../../src/errors";

const IS_GRAPH_LAST = true;

const STEP: Expression = { kind: "Number", value: 1, location: { line: 1, column: 1 } };

const createFairAction = (): [LiveEnabled, LiveAction] => {
  const enabled: LiveEnabled = { kind: "Enabled", step: STEP, scope: undefined };
  return [
    enabled,
    {
      kind: "Action",
      expression: STEP,
      subscript: undefined,
      subscriptVariables: undefined,
      scope: undefined,
      enabled,
    },
  ];
};

const createSolution = (fair: [LiveEnabled, LiveAction][]): Solution => ({
  tableau: undefined,
  promises: [],
  stateChecks: [],
  actionChecks: fair.map((pair) => ({
    kind: "Or",
    operands: [{ kind: "Not", body: pair[0] }, pair[1]],
  })),
  actionKeys: fair.map((_pair, index) => `fair ${index}`),
  models: [{ eventuallyAlways: [], infinitelyOftenStates: [], infinitelyOftenActions: [] }],
  isFulfilling: () => true,
});

const runSteps = (count: number, holdsStep: (results: Int8Array) => void) => {
  const solution = createSolution(Array.from({ length: count }, createFairAction));
  const calls: number[] = [];
  let joined = 0;
  const graph = createLiveGraph<number>(
    [solution],
    {
      holds: (position) => {
        calls.push(position);
        return true;
      },
      holdsStep: (_state, _next, results) => {
        joined++;
        holdsStep(results);
      },
      isShared: true,
      isLevelRead: false,
      isIndexExact: false,
      isSame: (left, right) => left === right,
      setSource: () => {},
    },
    {
      getFingerprint: (successor) => successor.index,
      getLevel: () => 1,
      forEachActionSuccessors: () => {},
    },
    IS_GRAPH_LAST,
  );
  graph.addInitialState(0, 0);
  graph.addState(0, 0, [{ index: 1, state: 1 }]);
  return { calls: calls.length, joined };
};

describe("the actions of a liveness check", () => {
  it("are evaluated together when they are few, with those of a fairness condition", () => {
    const few = Array.from({ length: 8 }, createFairAction);
    expect([...getStepAtoms([createSolution(few)])]).toEqual(few.map((pair) => pair[1]));
    const many = Array.from({ length: 9 }, createFairAction);
    expect(getStepAtoms([createSolution(many)]).size).toBe(0);
  });

  it("keep the actions that every step needs when there are many", () => {
    const many = createSolution(Array.from({ length: 9 }, createFairAction));
    const needed: LiveAction = { ...createFairAction()[1], enabled: undefined };
    many.actionChecks.push({ kind: "Not", body: needed });
    many.actionKeys.push("needed");
    expect([...getStepAtoms([many])]).toEqual([needed]);
  });

  it("run once for a step", () => {
    const one = runSteps(1, (results) => results.fill(1));
    const four = runSteps(4, (results) => results.fill(1));
    expect([one.joined, four.joined]).toEqual([2, 2]);
    expect([one.calls, four.calls]).toEqual([1, 4]);
  });

  it("run one by one when running them together fails", () => {
    const failed = runSteps(3, (results) => {
      results.fill(0);
      throw new TlaEvaluationError("one of them");
    });
    expect(failed).toEqual({ calls: 9, joined: 2 });
  });
});
