import { describe, expect, it } from "vite-plus/test";
import { findRowPlan, PackedStates } from "../../src/packed-states";
import { createRuleRunner } from "../../src/rule-engine";
import { PlanKind } from "../../src/rule-plans";
import { compileRule, type RuleShape } from "../../src/rule-program";
import type { StatePlan } from "../../src/state-codec";
import { ESCAPED, HELPERS, type Plain } from "../../src/typed-tier-runtime";

const createPlan = (kind: number, items: StatePlan[] = []): StatePlan => ({
  kind,
  byteCount: 4,
  isRecursive: false,
  items,
  shapes: [],
});

const WORD: RuleShape = { kind: "word" };
const ITEM: RuleShape = { kind: "array", item: undefined, fields: [WORD, { kind: "boolean" }] };
const PAIR: RuleShape = { kind: "array", item: undefined, fields: [WORD, WORD], length: 2 };
const SHAPES: RuleShape[] = [{ kind: "array", item: ITEM, fields: [] }, PAIR, WORD];
const SCALAR = createPlan(PlanKind.Scalar);
const ITEM_PLAN = createPlan(PlanKind.Fixed, [SCALAR, createPlan(PlanKind.Boolean)]);
const PLANS = [
  createPlan(PlanKind.List, [ITEM_PLAN]),
  createPlan(PlanKind.Fixed, [SCALAR, SCALAR]),
  SCALAR,
];

const createState = (seed: number): Plain[] => [
  Array.from({ length: seed % 4 }, (_value, index): Plain => [
    (seed * 7 + index) % 5,
    (seed + index) % 3 === 0,
  ]),
  [(seed % 6) - 2, seed % 4],
  seed % 11,
];

const STATES = Array.from({ length: 240 }, (_value, index) => createState(index));

const RULES: [string, string][] = [
  ["unchanged states", "emit(S, true);"],
  ["a changed number", "S0[0] = v; S0[1] = p; S0[2] = H.add(n, 1); emit(S0, false);"],
  ["an added item", "S0[0] = H.append(v, [n % 3, true]); S0[1] = p; S0[2] = n; emit(S0, false);"],
  [
    "a removed item",
    "if (v.length !== 0) { S0[0] = H.tail(v); S0[1] = p; S0[2] = n; emit(S0, false); }",
  ],
  [
    "items read in a loop",
    "for (let i = 1, e = v.length; i <= e; i++) { if ((v[i - 1] ?? H.deopt())[1]) { S0[0] = v; S0[1] = p; S0[2] = (v[i - 1] ?? H.deopt())[0]; emit(S0, false); } }",
  ],
  [
    "an item that moves to the end",
    "if (v.length !== 0) { const first = v[0] ?? H.deopt(); S0[0] = H.append(H.tail(v), first); S0[1] = p; S0[2] = n; emit(S0, false); }",
  ],
  ["numbers of a pair", "S0[0] = v; S0[1] = [p[1], p[0]]; S0[2] = p[0]; emit(S0, false);"],
  [
    "a copied pair",
    "const c = p.slice(); c[1] = n; S0[0] = v; S0[1] = c; S0[2] = n; emit(S0, false);",
  ],
  [
    "a value that depends on a test",
    "const x = n > 5 ? H.append(v, [1, false]) : v; S0[0] = x; S0[1] = p; S0[2] = n; emit(S0, false);",
  ],
  ["a new sequence", "S0[0] = [[p[1], n > 3], [0, false]]; S0[1] = p; S0[2] = n; emit(S0, false);"],
  [
    "a replaced item of a sequence",
    "if (v.length > 1) { S0[0] = H.setAt(v, 0, [n % 3, true]); S0[1] = p; S0[2] = n; emit(S0, false); const w = H.setAt(v, v.length - 1, [n % 3, false]); S0[0] = w; S0[1] = p; S0[2] = w[0][0]; emit(S0, false); }",
  ],
  [
    "a replaced item of a pair",
    "S0[0] = v; S0[1] = H.setAt(p, 1, n); S0[2] = n; emit(S0, false); S0[0] = v; S0[1] = H.setAt(H.setAt(p, 0, n), 1, p[0]); S0[2] = n; emit(S0, false);",
  ],
  [
    "a copy with two names",
    "const c = p.slice(); const d = c; c[1] = n; S0[0] = v; S0[1] = d; S0[2] = d[1]; emit(S0, false);",
  ],
  [
    "a copy that one path changes",
    "const c = p.slice(); if (n > 4) { c[0] = n; } S0[0] = v; S0[1] = c; S0[2] = c[0]; emit(S0, false);",
  ],
  [
    "a copy that a loop changes",
    "const c = p.slice(); for (let i = 0; i < 2; i++) c[i] = H.add(c[i], i); S0[0] = v; S0[1] = c; S0[2] = n; emit(S0, false);",
  ],
  [
    "a copy that a later change leaves alone",
    "const c = p.slice(); const d = c.slice(); c[1] = n; S0[0] = v; S0[1] = d; S0[2] = c[1]; emit(S0, false); S0[0] = v; S0[1] = c; S0[2] = d[1]; emit(S0, false);",
  ],
  [
    "a function that returns its input or a copy",
    "const f = (s, k) => { if (k === s[1]) return s; const x = s.slice(); x[1] = k; return x; }; const c = f(p, n); S0[0] = v; S0[1] = c; S0[2] = n; emit(S0, false);",
  ],
  [
    "a function that returns new arrays on two paths",
    "const f = (k) => { if (k > 4) return [k, 0]; return [1, k]; }; const c = f(n); S0[0] = v; S0[1] = c; S0[2] = c[0]; emit(S0, false);",
  ],
  [
    "a value made on first use",
    "const c = (() => { let l; const f = () => [n, 1]; return n > 2 ? p : (l ??= f()); })(); S0[0] = v; S0[1] = c; S0[2] = c[1]; emit(S0, false);",
  ],
  [
    "mapped items",
    "const c = p.map((x, i) => i === 1 ? n : x); S0[0] = v; S0[1] = c; S0[2] = n; emit(S0, false);",
  ],
  [
    "tests of every item",
    "if (p.every((x) => x > -2 && x < n)) { S0[0] = v; S0[1] = p; S0[2] = 0; emit(S0, false); } if (v.every((x, i) => x[1] || x[0] !== i)) { S0[0] = v; S0[1] = p; S0[2] = 1; emit(S0, false); }",
  ],
  [
    "tests of some item",
    "if (v.some((x) => x[1] && p.some((y) => y === x[0]))) { S0[0] = v; S0[1] = p; S0[2] = 2; emit(S0, false); } if (!v.some((x) => x[1])) { S0[0] = v; S0[1] = p; S0[2] = 3; emit(S0, false); }",
  ],
  [
    "an empty sequence",
    "S0[0] = []; S0[1] = p; S0[2] = n; emit(S0, false); S0[0] = v; S0[1] = p; S0[2] = 0; emit(S0, false);",
  ],
].map((rule) => [
  rule[0],
  `const v = state[0], p = state[1], n = (state[2] | 0); ${rule[1].replace("emit(S, true)", "S0[0] = v; S0[1] = p; S0[2] = n; emit(S0, true)").replaceAll("n % 3", "(n & 3)")}`,
]);

const getStates = () => {
  const plan = findRowPlan(
    PLANS.map((variable) => ({ plan: variable, hashKind: 0 })),
    STATES,
  );
  if (plan === undefined) throw new Error("expected a plan");
  return new PackedStates(plan);
};

const runPlain = (source: string) => {
  const run = new Function("H", "S0", "state", "emit", source);
  return (state: Plain[]) => {
    const found: Plain[][] = [];
    const next: Plain[] = [];
    run(HELPERS, next, state, () => found.push(structuredClone(next)));
    return found;
  };
};

const runPacked = (source: string, states: PackedStates) => {
  const constants = { H: HELPERS };
  const program = compileRule(source, {
    constants,
    states: ["state"],
    shapes: SHAPES,
    isStateEmitted: true,
    packed: states,
  });
  const width = states.plan.width;
  const emitted = new Int32Array(64 * width);
  const runner = createRuleRunner(program, emitted, () => {
    throw new Error("expected less states");
  });
  return (state: Plain[]) => {
    states.write(state, runner.registers, 0);
    runner.setEmitted(emitted, 0);
    runner.run();
    const found: Plain[][] = [];
    const size = runner.getEmittedSize();
    for (let start = 0; start < size; start += width) found.push(states.read(emitted, start));
    return found;
  };
};

const isEscaping = (states: PackedStates, found: Plain[][]) => {
  const words = new Int32Array(states.plan.width);
  return found.some((state) => {
    states.write(state, words, 0);
    return states.isEscaped(words, 0);
  });
};

describe("rules of packed states", () => {
  it.each(RULES)("emit the same states for %s", (_name, source) => {
    const states = getStates();
    const plain = runPlain(source);
    const packed = runPacked(source, states);
    let compared = 0;
    for (const state of STATES) {
      const expected = plain(state);
      try {
        expect(packed(state)).toEqual(expected);
        compared++;
      } catch (error) {
        if (error !== ESCAPED) throw error;
        expect(isEscaping(states, expected)).toBe(true);
      }
    }
    expect(compared).toBeGreaterThan(20);
  });

  it("compares states and their parts", () => {
    const states = getStates();
    const width = states.plan.width;
    const program = compileRule(
      "if (parent !== undefined && state[0] === parent[0]) return true; return state[1] === parent[1];",
      { constants: { H: HELPERS }, states: ["state", "parent"], shapes: SHAPES, packed: states },
    );
    const runner = createRuleRunner(program, new Int32Array(0), () => {});
    const isSame = (left: Plain, right: Plain) => JSON.stringify(left) === JSON.stringify(right);
    for (let index = 1; index < STATES.length; index++) {
      const [state, parent] = [STATES[index], STATES[(index * 5) % STATES.length]];
      states.write(state, runner.registers, 0);
      states.write(parent, runner.registers, width);
      const expected = isSame(state[0], parent[0]) || isSame(state[1], parent[1]);
      expect(runner.run() !== 0).toBe(expected);
    }
  });
});
