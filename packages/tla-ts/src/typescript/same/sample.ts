import { getPresent } from "../../get-present";
import type { ElementSymbols, Input } from "./inputs";
import type { LoopRecord } from "./loops";
import {
  evaluateTerms,
  getSubterms,
  type Assignment,
  type Constant,
  type Sort,
  type Term,
} from "./terms";

const NUMBERS = [
  0,
  -0,
  1,
  -1,
  2,
  0.1,
  0.5,
  10,
  NaN,
  Infinity,
  -Infinity,
  2 ** 31,
  2 ** 53,
  1e21,
  5e-324,
  Number.MAX_VALUE,
];

const TEXTS = ["", "a", "b", "ab", "A", " ", " a ", "0", "\uD800"];

const LOOP_SAMPLES = 60;

const LONGEST_SAMPLE = 4;

type Pick = <Entry>(entries: readonly Entry[]) => Entry;

const createPick = (): Pick => {
  let seed = 1;
  return (entries) => {
    seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
    return entries[(seed >>> 8) % entries.length];
  };
};

const getSimplicity = (constant: Constant) =>
  typeof constant === "number" && Number.isInteger(constant) && Math.abs(constant) <= 1000
    ? Math.abs(constant) + (Object.is(Math.sign(constant), 0) || constant > 0 ? 0 : 0.5)
    : Infinity;

const getConstants = (terms: readonly Term[]): Record<Sort, readonly Constant[]> => {
  const numbers = new Set<Constant>(NUMBERS);
  const texts = new Set<Constant>(TEXTS);
  for (const term of terms) {
    if (term.kind !== "literal") continue;
    if (typeof term.value === "string") {
      texts.add(term.value).add(`${term.value}a`).add(term.value.toUpperCase());
    }
    if (typeof term.value === "number") {
      numbers
        .add(term.value)
        .add(term.value + 1)
        .add(term.value - 1);
    }
  }
  const ordered = [...numbers, -0].sort((left, right) => {
    const difference = getSimplicity(left) - getSimplicity(right);
    return Number.isNaN(difference) ? 0 : difference;
  });
  return { Bool: [false, true], Int: [0], Num: ordered, String: [...texts] };
};

const pickAssignment = (
  symbols: Iterable<Term>,
  input: Input,
  constants: Record<Sort, readonly Constant[]>,
  pick: Pick,
) =>
  new Map<Term, Constant>(
    Array.from(symbols, (symbol) => [
      symbol,
      pick(input.symbols.get(symbol) ?? constants[symbol.sort]),
    ]),
  );

export const findCounterexample = (
  claim: Term,
  input: Input,
  attempts: number,
): Assignment | undefined => {
  const terms = getSubterms([claim]);
  const constants = getConstants(terms);
  const pick = createPick();
  const isFalse = (assignment: Assignment) => evaluateTerms(terms, assignment).get(claim) === false;
  for (let attempt = 0; attempt < attempts; attempt++) {
    let assignment: Assignment = pickAssignment(input.symbols.keys(), input, constants, pick);
    if (!isFalse(assignment)) continue;
    for (let hasChanged = true; hasChanged;) {
      hasChanged = false;
      for (const [symbol, listed] of input.symbols) {
        for (const constant of listed ?? constants[symbol.sort]) {
          if (Object.is(assignment.get(symbol), constant)) break;
          const smaller = new Map(assignment).set(symbol, constant);
          if (!isFalse(smaller)) continue;
          assignment = smaller;
          hasChanged = true;
          break;
        }
      }
    }
    return assignment;
  }
  return undefined;
};

export const findBroken = (
  assumed: readonly Term[],
  claims: readonly Term[],
  assignment: Assignment,
): ReadonlySet<Term> => {
  const terms = getSubterms([...assumed, ...claims]);
  const constants = getConstants(terms);
  const broken = new Set<Term>();
  const addBroken = (tried: Assignment) => {
    const values = evaluateTerms(terms, tried);
    if (!assumed.every((term) => values.get(term) === true)) return;
    for (const claim of claims) if (values.get(claim) !== true) broken.add(claim);
  };
  addBroken(assignment);
  for (const symbol of assignment.keys()) {
    for (const constant of constants[symbol.sort]) {
      addBroken(new Map(assignment).set(symbol, constant));
    }
  }
  return broken;
};

interface LoopSample {
  steps: ReadonlyMap<string, readonly Assignment[]>;
}

export const sampleLoops = (
  loops: readonly LoopRecord[],
  input: Input,
  roots: readonly Term[],
): readonly LoopSample[] => {
  const constants = getConstants(getSubterms(roots));
  const pick = createPick();
  const elementSymbols = new Set(
    [...input.elements.values()].flatMap((element) => element.symbols),
  );
  const evaluators = loops.map((loop) => ({
    initials: getSubterms(loop.variables.map((variable) => variable.initial)),
    nexts: getSubterms(loop.variables.map((variable) => variable.next)),
  }));
  const createSteps = (element: ElementSymbols, outer: Assignment) =>
    Array.from({ length: pick([0, 1, 2, LONGEST_SAMPLE]) + 1 }, (_value, index) =>
      new Map([...outer, ...pickAssignment(element.symbols, input, constants, pick)]).set(
        element.position,
        index,
      ),
    );
  return Array.from({ length: LOOP_SAMPLES }, () => {
    const outer = pickAssignment(
      [...input.symbols.keys()].filter((symbol) => !elementSymbols.has(symbol)),
      input,
      constants,
      pick,
    );
    const steps = new Map(
      Array.from(input.elements, (entry) => [entry[0], createSteps(entry[1], outer)]),
    );
    for (const [index, loop] of loops.entries()) {
      const own = getPresent(steps.get(loop.path));
      const starts = evaluateTerms(evaluators[index].initials, own[0]);
      for (const variable of loop.variables) {
        own[0].set(variable.current, getPresent(starts.get(variable.initial)));
      }
      for (const [position, step] of own.slice(0, -1).entries()) {
        const values = evaluateTerms(evaluators[index].nexts, step);
        for (const variable of loop.variables) {
          own[position + 1].set(variable.current, getPresent(values.get(variable.next)));
        }
      }
      const last = getPresent(own.at(-1));
      const finals = loop.variables.map((variable) => ({
        final: variable.final,
        value: getPresent(last.get(variable.current)),
      }));
      for (const list of steps.values()) {
        for (const step of list) for (const found of finals) step.set(found.final, found.value);
      }
    }
    return { steps };
  });
};
