import { describe, expect, it } from "vite-plus/test";
import {
  compileMasks,
  LIVE_SOURCE_WORD,
  LIVE_STATE_WORD,
  LIVE_STEP_WORD,
  LIVE_SUCCESSOR_WORD,
  MASK_WORDS,
  type MaskTerms,
} from "../../src/live-masks";
import type { Expression } from "../../src/ast";
import type { LiveExpression } from "../../src/tableau";

const EXPRESSION: Expression = { kind: "Number", value: 1, location: { line: 1, column: 1 } };
const enabled: LiveExpression = { kind: "Enabled", step: EXPRESSION, scope: undefined };
const state: LiveExpression = { kind: "State", expression: EXPRESSION, scope: undefined };
const step: LiveExpression = {
  kind: "Action",
  expression: EXPRESSION,
  subscript: undefined,
  subscriptVariables: undefined,
  scope: undefined,
};
const PLACES = new Map<LiveExpression, number>([
  [enabled, LIVE_SOURCE_WORD | 17],
  [state, LIVE_STATE_WORD | 31],
  [step, LIVE_STEP_WORD | 2],
]);
const getPlace = (atom: LiveExpression) => PLACES.get(atom) ?? 0;

const not = (body: LiveExpression): LiveExpression => ({ kind: "Not", body });
const and = (...operands: LiveExpression[]): LiveExpression => ({ kind: "And", operands });
const either = (...operands: LiveExpression[]): LiveExpression => ({ kind: "Or", operands });

const holds = (terms: MaskTerms, check: number, words: number[]) =>
  terms.checks.some(
    (owner, term) =>
      owner === check &&
      words.every((word, position) => {
        const start = term * MASK_WORDS + 2 * position;
        return (word & terms.masks[start]) === terms.masks[start + 1];
      }),
  );

const evaluate = (expression: LiveExpression, held: Set<LiveExpression>): boolean => {
  switch (expression.kind) {
    case "Boolean":
      return expression.value;
    case "Not":
      return !evaluate(expression.body, held);
    case "And":
      return expression.operands.every((operand) => evaluate(operand, held));
    case "Or":
      return expression.operands.some((operand) => evaluate(operand, held));
    default:
      return held.has(expression);
  }
};

const CHECKS: [string, LiveExpression][] = [
  ["an atom", step],
  ["a negated atom", not(state)],
  ["weak fairness", either(not(enabled), step)],
  ["its negation", not(either(not(enabled), step))],
  ["a conjunction of disjunctions", and(either(enabled, state), either(not(state), step))],
  ["a contradiction", and(state, not(state))],
  ["a tautology", either(step, not(step))],
  ["constants", and({ kind: "Boolean", value: true }, not({ kind: "Boolean", value: false }))],
  ["an empty conjunction", either({ kind: "Boolean", value: false }, and())],
  ["an empty disjunction", either()],
];

describe("the masks of a check", () => {
  it.each(CHECKS)("hold when %s does", (_name, check) => {
    const terms = compileMasks([not(check), check], getPlace);
    expect(terms).toBeDefined();
    if (terms === undefined) return;
    for (let bits = 0; bits < 8; bits++) {
      const atoms = [enabled, state, step].filter((_atom, position) => (bits >> position) & 1);
      const held = new Set(atoms);
      const words = [
        held.has(enabled) ? 1 << 17 : ~(1 << 17),
        held.has(state) ? 1 << 31 : ~(1 << 31),
        held.has(step) ? 1 << 2 : ~(1 << 2),
      ];
      expect(holds(terms, 1, words)).toBe(evaluate(check, held));
      expect(holds(terms, 0, words)).toBe(!evaluate(check, held));
    }
  });

  it("don't exist for what bits don't tell", () => {
    expect(compileMasks([{ kind: "Next", body: step }], getPlace)).toBeUndefined();
    expect(compileMasks([state], () => LIVE_SUCCESSOR_WORD)).toBeUndefined();
    expect(compileMasks([state], () => LIVE_STEP_WORD)).toBeUndefined();
    expect(compileMasks([step], () => LIVE_STATE_WORD)).toBeUndefined();
  });

  it("don't exist for a check with many terms", () => {
    const pairs = Array.from({ length: 5 }, () => [{ ...state }, { ...enabled }]);
    const positions = new Map<LiveExpression, number>(
      pairs.flat().map((atom, position) => [atom, position]),
    );
    const getOwnPlace = (atom: LiveExpression) =>
      (atom.kind === "State" ? LIVE_STATE_WORD : LIVE_SOURCE_WORD) | (positions.get(atom) ?? 0);
    const clauses = pairs.map((pair) => either(...pair));
    expect(compileMasks([and(...clauses.slice(0, 4))], getOwnPlace)?.checks).toHaveLength(16);
    expect(compileMasks([and(...clauses)], getOwnPlace)).toBeUndefined();
  });
});
