import { describe, expect, it } from "vite-plus/test";
import { PlanKind } from "../../src/rule-plans";
import { findRowPlan, PackedStates, type RowPlan } from "../../src/packed-states";
import type { StatePlan } from "../../src/state-codec";
import type { Plain } from "../../src/typed-tier-runtime";

const createPlan = (kind: number, items: StatePlan[] = []): StatePlan => ({
  kind,
  byteCount: 4,
  isRecursive: false,
  items,
  shapes: [],
});

const SCALAR = createPlan(PlanKind.Scalar);
const BOOLEAN = createPlan(PlanKind.Boolean);
const SEQUENCE = createPlan(PlanKind.List, [SCALAR]);
const PAIR = createPlan(PlanKind.Fixed, [SCALAR, BOOLEAN]);
const NETWORK = createPlan(PlanKind.Fixed, [
  createPlan(PlanKind.List, [PAIR]),
  createPlan(PlanKind.List, [PAIR]),
]);
const PLANS = [SEQUENCE, NETWORK, SCALAR, BOOLEAN];

const createState = (seed: number): Plain[] => {
  const pair: Plain = [seed % 6, seed % 2 === 0];
  return [
    Array.from({ length: seed % 5 }, (_value, index) => (seed + index) % 9),
    [Array.from({ length: seed % 3 }, () => pair), Array.from({ length: seed % 2 }, () => pair)],
    seed - 50,
    seed % 3 === 0,
  ];
};

const getPlan = (plans: StatePlan[], states: Plain[][]): RowPlan => {
  const plan = findRowPlan(plans, states);
  if (plan === undefined) throw new Error("expected a plan");
  return plan;
};

const writeRow = (states: PackedStates, state: Plain[]) => {
  const words = new Int32Array(states.plan.width + 2).fill(7);
  states.write(state, words, 1);
  expect([words[0], words[words.length - 1]]).toEqual([7, 7]);
  return words;
};

describe("packed states", () => {
  const samples = Array.from({ length: 100 }, (_value, index) => createState(index));

  it("reads back what it wrote", () => {
    const states = new PackedStates(getPlan(PLANS, samples));
    for (const sample of samples) {
      const words = writeRow(states, sample);
      expect(states.isEscaped(words, 1)).toBe(false);
      expect(states.read(words, 1)).toEqual(sample);
    }
    expect(states.values.list).toHaveLength(0);
  });

  it("gives different states different words", () => {
    const states = new PackedStates(getPlan(PLANS, samples));
    const rows = samples.map((sample) => writeRow(states, sample).join(" "));
    expect(new Set(rows).size).toBe(samples.length);
  });

  it.each<[string, Plain[]]>([
    ["a sequence that is too long", [Array.from({ length: 40 }, () => 1), [[], []], 0, true]],
    ["a number that is too large", [[2 ** 29], [[], []], 0, true]],
    ["a number that is too small", [[-1], [[], []], 0, true]],
    ["a number that isn't a word", [[1], [[], []], 2 ** 40, true]],
  ])("keeps %s", (_name, state) => {
    const states = new PackedStates(getPlan(PLANS, samples));
    const words = writeRow(states, state);
    expect(states.isEscaped(words, 1)).toBe(true);
    expect(states.read(words, 1)).toEqual(state);
    expect(writeRow(states, structuredClone(state))).toEqual(words);
    expect(states.values.list).toHaveLength(1);
  });

  it("leaves room for a number that still grows before a length that doesn't", () => {
    const list = createPlan(PlanKind.List, [SCALAR]);
    const growing = Array.from({ length: 100 }, (_value, index): Plain[] => [[index >> 2, 0]]);
    const settled = Array.from({ length: 100 }, (_value, index): Plain[] => [[index % 25, 0]]);
    const isKept = (samplesOf: Plain[][], state: Plain[]) => {
      const states = new PackedStates(getPlan([list], samplesOf));
      return !states.isEscaped(writeRow(states, state), 1);
    };
    expect(isKept(growing, [[1000, 0]])).toBe(true);
    expect(isKept(settled, [[1000, 0]])).toBe(false);
    expect(isKept(settled, [[24, 0, 1]])).toBe(true);
  });

  it("writes the same words on every thread for values it holds by hash", () => {
    const wide = createPlan(PlanKind.List, [SEQUENCE]);
    const few = Array.from({ length: 200 }, (_value, index): Plain[] => [
      [Array.from({ length: 12 }, () => index % 4), [index % 3]],
      index,
    ]);
    const plan = getPlan([wide, SCALAR], few);
    const first = new PackedStates(plan);
    const second = new PackedStates(plan);
    const rows = few.map((state) => writeRow(first, state));
    for (const [index, state] of few.toReversed().entries()) {
      expect(writeRow(second, state)).toEqual(rows[few.length - 1 - index]);
    }
    for (const [index, row] of rows.entries()) expect(first.read(row, 1)).toEqual(few[index]);
    expect(first.values.list).toHaveLength(12);
  });

  it("leaves states alone when most values are large and different", () => {
    const states = Array.from({ length: 200 }, (_value, index): Plain[] => [
      Array.from({ length: 20 }, (_item, place) => index * 1000 + place),
    ]);
    expect(findRowPlan([SEQUENCE], states)).toBeUndefined();
  });

  it("holds a variable that never has items", () => {
    const states = new PackedStates(getPlan([SEQUENCE], [[[]], [[]]]));
    for (const state of [[[]], [[3]], [[1, 2]]]) {
      expect(states.read(writeRow(states, state), 1)).toEqual(state);
    }
  });
});
