import type { LiveExpression } from "./tableau";

const IS_HELD = true;

/** The word that says whether an atom holds, or'd with the position of its bit in that word. */
export const LIVE_SOURCE_WORD = 0;
export const LIVE_STEP_WORD = 32;
export const LIVE_STATE_WORD = 64;
export const LIVE_SUCCESSOR_WORD = 96;
export const LIVE_WORD_KINDS = 96;

/** How many words a term takes: which bits it reads in the source, state and step words, each before what they are. */
export const MASK_WORDS = 6;
export const SOURCE_MASK = 0;
export const STATE_MASK = 2;
export const STEP_MASK = 4;
const MAXIMUM_TERMS = 16;

/** Conjunctions of atoms and negated atoms, in the order of the checks that hold if any of theirs does. */
export interface MaskTerms {
  masks: Int32Array;
  checks: Int32Array;
}

type LiveAtomExpression = Extract<LiveExpression, { kind: "State" | "Enabled" | "Action" }>;

const getMaskOffset = (place: number, isStep: boolean) => {
  const kind = place & LIVE_WORD_KINDS;
  if (isStep) return kind === LIVE_STEP_WORD ? STEP_MASK : undefined;
  if (kind === LIVE_SOURCE_WORD) return SOURCE_MASK;
  return kind === LIVE_STATE_WORD ? STATE_MASK : undefined;
};

const joinTerms = (left: number[], right: number[]): number[][] => {
  const joined = left.map((word, offset) => word | right[offset]);
  for (let offset = 0; offset < MASK_WORDS; offset += 2) {
    const shared = left[offset] & right[offset];
    if (((left[offset + 1] ^ right[offset + 1]) & shared) !== 0) return [];
  }
  return [joined];
};

/** The terms of checks over atoms, or undefined if a check needs more than the atoms' bits or too many terms. */
export const compileMasks = (
  checks: LiveExpression[],
  getPlace: (atom: LiveAtomExpression) => number,
): MaskTerms | undefined => {
  const getTerms = (expression: LiveExpression, isHeld: boolean): number[][] | undefined => {
    switch (expression.kind) {
      case "Boolean":
        return expression.value === isHeld ? [[0, 0, 0, 0, 0, 0]] : [];
      case "Not":
        return getTerms(expression.body, !isHeld);
      case "And":
      case "Or": {
        const isEvery = (expression.kind === "And") === isHeld;
        let terms: number[][] = isEvery ? [[0, 0, 0, 0, 0, 0]] : [];
        for (const operand of expression.operands) {
          const added = getTerms(operand, isHeld);
          if (added === undefined) return undefined;
          terms = isEvery
            ? terms.flatMap((left) => added.flatMap((right) => joinTerms(left, right)))
            : terms.concat(added);
          if (terms.length > MAXIMUM_TERMS) return undefined;
        }
        return terms;
      }
      case "State":
      case "Enabled":
      case "Action": {
        const place = getPlace(expression);
        const offset = getMaskOffset(place, expression.kind === "Action");
        if (offset === undefined) return undefined;
        const bit = 1 << (place & 31);
        const term = [0, 0, 0, 0, 0, 0];
        term[offset] = bit;
        term[offset + 1] = isHeld ? bit : 0;
        return [term];
      }
      default:
        return undefined;
    }
  };
  const masks: number[] = [];
  const positions: number[] = [];
  for (let check = 0; check < checks.length; check++) {
    const terms = getTerms(checks[check], IS_HELD);
    if (terms === undefined) return undefined;
    for (const term of terms) {
      masks.push(...term);
      positions.push(check);
    }
  }
  return { masks: Int32Array.from(masks), checks: Int32Array.from(positions) };
};
