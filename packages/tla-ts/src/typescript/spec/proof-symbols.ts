import { TlaTypeScriptError } from "../../errors";
import {
  createFunction,
  createModelValue,
  createSet,
  createSortedFunction,
  formatValue,
  getSequenceElements,
  setFunctionClass,
  valuesEqual,
  type Value,
} from "../../values";

interface LinearTerm {
  variable: string;
  coefficient: number;
}

/** A sum of integer variables, each times a constant other than 0, and a constant, with its variables in order. */
export interface Linear {
  terms: readonly LinearTerm[];
  offset: number;
}

/** A symbolic integer. */
export interface SymbolicInteger {
  kind: "Integer";
  text: string;
  linear: Linear;
}

/** A symbolic boolean, with the sums that it says are each at least 0, or none where that isn't what it says. */
export interface SymbolicBoolean {
  kind: "Boolean";
  text: string;
  bounds: readonly Linear[];
  variables: readonly string[];
  /** The boolean that this one is the opposite of, where bounds can't say so. */
  opposite: Value | undefined;
}

/** The text that ToString gives of a value that holds symbols. */
export interface SymbolicText {
  kind: "Text";
  value: Value;
}

/** A value over the symbols of its parts, with the ranges of its integers and the facts of its other parts. */
export interface SequenceElement {
  value: Value;
  intervals: readonly (readonly [string, Interval])[];
  facts: readonly string[];
}

/** What a term that a path reads of a symbolic sequence equals, with the facts of its parts and the lemmas that give both. */
export interface SequenceRead {
  value: Value;
  /** The range of each integer that value is made of. */
  intervals: readonly (readonly [string, Interval])[];
  facts: readonly string[];
  lemmas: readonly string[];
  /** The definitions that the proof of both unfolds. */
  definitions: readonly string[];
  /** The formulas about constants that the proof of both takes, which check() evaluates. */
  closed: readonly string[];
}

/** A symbolic sequence: the elements of the sequence that source names but its last ones, then others. */
export interface SymbolicSequence {
  kind: "Sequence";
  source: string;
  /** The variable that is the source's length. */
  size: string;
  dropped: number;
  added: readonly Value[];
  /** The TLA+ set of the source's elements. */
  set: string;
  /** The source's element at position, which term names. */
  getElement: (term: string, position: Linear) => SequenceElement;
}

/** The properties of an array object of JS.tla whose elements are a symbolic sequence. */
export interface SymbolicProperties {
  kind: "Properties";
  elements: Value;
  /** The properties whose keys aren't array indices, by key. */
  named: Value;
}

/** The text that JS.tla gives the property key of an array index. */
export interface SymbolicDigits {
  kind: "Digits";
  index: Value;
}

/** A value that nothing reads the parts of. */
export interface SymbolicOpaque {
  kind: "Opaque";
  text: string;
  /** Whether it is JS.tla's Empty, or undefined where nothing tells. */
  isEmpty: Value | undefined;
}

interface ChoiceOption {
  /** The string that the choice is of. */
  name: string;
  value: Value;
}

/** The value of one of a few options, whose name the term subject gives. */
export interface SymbolicChoice {
  kind: "Choice";
  text: string;
  subject: string;
  options: readonly ChoiceOption[];
}

/** Entries of a heap that follow others, or a gap whose entries nothing tells. */
export interface HeapRun {
  /** The number of entries before the first. */
  start: Value;
  entries: readonly Value[];
  /** What is known of the entries just before the first, where anything is. */
  gap: HeapGap | undefined;
}

/** Entries of a heap that each hold the object of one element of a sequence. */
export interface HeapGap {
  size: Linear;
  sequence: Value;
  /** What the proof states of the heap that holds the entries. */
  facts: readonly string[];
  /** The entry at a position from 1. */
  read: (position: Linear) => Value;
}

/** The pages of a heap whose entries nothing tells between those of front and each run, in order. */
export interface SymbolicPages {
  kind: "Pages";
  front: Value;
  runs: readonly HeapRun[];
}

export type Symbolic =
  | SymbolicInteger
  | SymbolicBoolean
  | SymbolicText
  | SymbolicSequence
  | SymbolicProperties
  | SymbolicDigits
  | SymbolicOpaque
  | SymbolicChoice
  | SymbolicPages;

export interface Interval {
  low: number;
  high: number;
}

/** A condition that a path of an evaluation took. */
export interface Decision {
  text: string;
  value: boolean;
  /** The sums that the decision makes at least 0, where it says so of any. */
  bounds: readonly Linear[];
}

/** The symbolic values of an evaluation, the ranges of its variables and the path it takes. */
export interface Symbols {
  table: Map<string, Symbolic>;
  intervals: Map<string, Interval>;
  /** The decisions to take at the conditions the evaluation can't decide, in order. */
  path: readonly boolean[];
  taken: Decision[];
  /** The ranges the path assumes its integers stay in, which a guard on the step states. */
  assumed: string[];
  /** The sums of two or more variables that the path makes at least 0. */
  known: Linear[];
  /** What the lemmas that the path takes values from state of the terms in them. */
  facts: string[];
  /** What the path reads of symbolic sequences, by term. */
  reads: Map<string, SequenceRead>;
  /** The range of the integers that JS.tla holds as such. */
  range: Interval;
}

/** The code units of the name of the length of an array. */
export const LENGTH_UNITS = [108, 101, 110, 103, 116, 104];
const DECISION_LIMIT = 200;

/** The range of an integer that nothing bounds. */
export const EVERY_INTEGER: Interval = {
  low: Number.NEGATIVE_INFINITY,
  high: Number.POSITIVE_INFINITY,
};

const getTermText = (term: LinearTerm) => {
  const size = Math.abs(term.coefficient);
  return size === 1 ? term.variable : `${size} * ${term.variable}`;
};

/** The TLA+ term of linear. */
export const getLinearText = (linear: Linear) => {
  const positive = linear.terms.filter((term) => term.coefficient > 0);
  const negative = linear.terms.filter((term) => term.coefficient < 0);
  const start = positive.length === 0 ? [String(linear.offset)] : positive.map(getTermText);
  const sum = [start.join(" + "), ...negative.map(getTermText)].join(" - ");
  return positive.length === 0 || linear.offset === 0
    ? sum
    : `${sum} ${linear.offset > 0 ? "+" : "-"} ${Math.abs(linear.offset)}`;
};

/** left plus scale times right. */
export const addLinear = (left: Linear, right: Linear, scale: number): Linear => {
  const coefficients = new Map(left.terms.map((term) => [term.variable, term.coefficient]));
  for (const term of right.terms) {
    coefficients.set(
      term.variable,
      (coefficients.get(term.variable) ?? 0) + scale * term.coefficient,
    );
  }
  return {
    terms: [...coefficients]
      .filter((entry) => entry[1] !== 0)
      .toSorted((first, second) => (first[0] < second[0] ? -1 : 1))
      .map((entry) => ({ variable: entry[0], coefficient: entry[1] })),
    offset: left.offset + scale * right.offset,
  };
};

const getConstant = (offset: number): Linear => ({ terms: [], offset });

/** variable plus offset. */
export const getVariableLinear = (variable: string, offset = 0): Linear => ({
  terms: [{ variable, coefficient: 1 }],
  offset,
});

const isSameLinear = (left: Linear, right: Linear) => {
  const difference = addLinear(left, right, -1);
  return difference.terms.length === 0 && difference.offset === 0;
};

/** Whether text mentions name. */
export const mentions = (text: string, name: string) => new RegExp(`\\b${name}\\b`).test(text);

/** text with argument in place of parameter. */
export const substituteText = (text: string, parameter: string, argument: string) =>
  text.replace(new RegExp(`\\b${parameter}\\b`, "g"), `(${argument})`);

/** linear with replacement in place of variable, and what integers gives in place of each other variable. */
export const substituteLinear = (
  linear: Linear,
  variable: string,
  replacement: Linear,
  integers: ReadonlyMap<string, Linear> = new Map(),
) =>
  linear.terms.reduce(
    (sum, term) =>
      addLinear(
        sum,
        term.variable === variable
          ? replacement
          : (integers.get(term.variable) ??
              getVariableLinear(
                substituteText(term.variable, variable, getLinearText(replacement)),
              )),
        term.coefficient,
      ),
    getConstant(linear.offset),
  );

export const createSymbols = (): Symbols => ({
  table: new Map(),
  intervals: new Map(),
  path: [],
  taken: [],
  assumed: [],
  known: [],
  facts: [],
  reads: new Map(),
  range: EVERY_INTEGER,
});

/** Starts an evaluation of one path: the decisions to take and what it knows of its variables. */
export const startPath = (
  symbols: Symbols,
  path: readonly boolean[],
  intervals: ReadonlyMap<string, Interval>,
  known: readonly Linear[] = [],
) => {
  symbols.path = path;
  symbols.taken = [];
  symbols.assumed = [];
  symbols.known = [...known];
  symbols.facts = [];
  symbols.reads = new Map();
  symbols.intervals = new Map(intervals);
};

export const addSymbol = (symbols: Symbols, symbolic: Symbolic) => {
  const name = `JsSymbol${symbols.table.size + 1}`;
  symbols.table.set(name, symbolic);
  return createModelValue(name);
};

export const getSymbolic = (symbols: Symbols, value: Value) =>
  typeof value === "object" && value.kind === "ModelValue"
    ? symbols.table.get(value.name)
    : undefined;

/** The integer linear, as a number where it has no variables. */
export const createLinear = (symbols: Symbols, linear: Linear): Value =>
  linear.terms.length === 0
    ? linear.offset
    : addSymbol(symbols, { kind: "Integer", text: getLinearText(linear), linear });

export const createInteger = (symbols: Symbols, variable: string, offset = 0) =>
  createLinear(symbols, getVariableLinear(variable, offset));

/** The boolean that the TLA+ term text names. */
export const createBooleanSymbol = (symbols: Symbols, text: string) =>
  addSymbol(symbols, {
    kind: "Boolean",
    text,
    bounds: [],
    variables: [text],
    opposite: undefined,
  });

/** The sequence that a term names, with none of its elements dropped and none added. */
export const createSequence = (
  symbols: Symbols,
  sequence: Pick<SymbolicSequence, "source" | "size" | "set" | "getElement">,
) => addSymbol(symbols, { kind: "Sequence", ...sequence, dropped: 0, added: [] });

/** The length of sequence. */
export const getSequenceLength = (sequence: SymbolicSequence) =>
  getVariableLinear(sequence.size, sequence.added.length - sequence.dropped);

/** Whether value is a symbol or holds one. */
export const hasSymbols = (symbols: Symbols, value: Value): boolean => {
  if (typeof value !== "object") return false;
  if (value.kind === "ModelValue") return getSymbolic(symbols, value) !== undefined;
  if (value.kind === "Set") return value.elements.some((element) => hasSymbols(symbols, element));
  return (
    value.kind === "Function" &&
    (value.domain.some((key) => hasSymbols(symbols, key)) ||
      value.range.some((inner) => hasSymbols(symbols, inner)))
  );
};

/** Each symbol that values hold, with those in its parts. */
export const getSymbolics = (symbols: Symbols, values: readonly Value[]) => {
  const found: Symbolic[] = [];
  const seen = new Set<Value>();
  const visit = (value: Value) => {
    if (typeof value !== "object" || seen.has(value)) return;
    seen.add(value);
    const symbolic = getSymbolic(symbols, value);
    if (symbolic !== undefined) found.push(symbolic);
    if (symbolic?.kind === "Text") visit(symbolic.value);
    if (symbolic?.kind === "Digits") visit(symbolic.index);
    if (symbolic?.kind === "Properties") {
      visit(symbolic.elements);
      visit(symbolic.named);
    }
    if (symbolic?.kind === "Sequence") for (const inner of symbolic.added) visit(inner);
    if (symbolic?.kind === "Pages") {
      visit(symbolic.front);
      for (const run of symbolic.runs) {
        for (const inner of [run.start, ...run.entries]) visit(inner);
        if (run.gap !== undefined) visit(run.gap.sequence);
      }
    }
    if (value.kind === "Set") for (const element of value.elements) visit(element);
    if (value.kind !== "Function") return;
    for (const key of value.domain) visit(key);
    for (const inner of value.range) visit(inner);
  };
  for (const value of values) visit(value);
  return found;
};

/** The variables of the symbols in values. */
export const getVariables = (symbols: Symbols, values: readonly Value[]) => [
  ...new Set(
    getSymbolics(symbols, values).flatMap((symbolic) => {
      if (symbolic.kind === "Integer") return symbolic.linear.terms.map((term) => term.variable);
      if (symbolic.kind === "Boolean") return symbolic.variables;
      return symbolic.kind === "Sequence" ? [symbolic.size] : [];
    }),
  ),
];

/** The sum that value is, where it is an integer. */
export const findLinear = (symbols: Symbols, value: Value): Linear | undefined => {
  if (typeof value === "number") return getConstant(value);
  const symbolic = getSymbolic(symbols, value);
  return symbolic?.kind === "Integer" ? symbolic.linear : undefined;
};

const getLinear = (symbols: Symbols, value: Value) => {
  const linear = findLinear(symbols, value);
  if (linear === undefined)
    throw new TlaTypeScriptError("tla-ts can't read a symbolic value as an integer");
  return linear;
};

const wrap = (text: string) => (/^[\w.]+$/.test(text) ? text : `(${text})`);

const createBoolean = (
  symbols: Symbols,
  text: string,
  bounds: readonly Linear[],
  variables: readonly string[],
): Value =>
  getBoundsTruth(symbols, bounds) ??
  addSymbol(symbols, { kind: "Boolean", text, bounds, variables, opposite: undefined });

const getLow = (symbols: Symbols, linear: Linear) =>
  linear.terms.reduce((sum, term) => {
    const interval = symbols.intervals.get(term.variable) ?? EVERY_INTEGER;
    return sum + term.coefficient * (term.coefficient > 0 ? interval.low : interval.high);
  }, linear.offset);

/** Whether the path makes linear at least 0, by its variables' ranges and at most count of the sums that it knows. */
export const isAtLeastZero = (symbols: Symbols, linear: Linear, count = 2): boolean =>
  getLow(symbols, linear) >= 0 ||
  (count > 0 &&
    symbols.known.some((known) => isAtLeastZero(symbols, addLinear(linear, known, -1), count - 1)));

/** The one value that the path leaves linear, if it does. */
export const findSettled = (symbols: Symbols, linear: Linear) => {
  const low = getLow(symbols, linear);
  return isAtLeastZero(symbols, addLinear(getConstant(low), linear, -1)) ? low : undefined;
};

const getNegatedBound = (bound: Linear) => addLinear(getConstant(-1), bound, -1);

const getBoundsTruth = (symbols: Symbols, bounds: readonly Linear[]) => {
  if (bounds.length === 0) return undefined;
  if (bounds.every((bound) => isAtLeastZero(symbols, bound))) return true;
  return bounds.some((bound) => isAtLeastZero(symbols, getNegatedBound(bound))) ? false : undefined;
};

/** Makes the path know that bound is at least 0. */
export const narrow = (symbols: Symbols, bound: Linear) => {
  const term = bound.terms[0];
  if (bound.terms.length > 1) {
    symbols.known.push(bound);
    return;
  }
  if (term === undefined) return;
  const interval = symbols.intervals.get(term.variable) ?? EVERY_INTEGER;
  const limit = -bound.offset / term.coefficient;
  symbols.intervals.set(
    term.variable,
    term.coefficient > 0
      ? { low: Math.max(interval.low, Math.ceil(limit)), high: interval.high }
      : { low: interval.low, high: Math.min(interval.high, Math.floor(limit)) },
  );
};

const findTruth = (symbols: Symbols, symbolic: SymbolicBoolean) =>
  getBoundsTruth(symbols, symbolic.bounds) ??
  symbols.taken.find((decision) => decision.text === symbolic.text)?.value;

/** Value with each boolean that family gives by a condition as that condition, where the evaluation's path settles it as value has it. */
export const restoreConditions = (symbols: Symbols, value: Value, family: Value): Value => {
  if (value === family) return value;
  if (typeof value === "boolean") {
    const symbolic = getSymbolic(symbols, family);
    return symbolic?.kind === "Boolean" && findTruth(symbols, symbolic) === value ? family : value;
  }
  const isRecord =
    typeof value === "object" &&
    typeof family === "object" &&
    value.kind === "Function" &&
    family.kind === "Function" &&
    value.domain.length === family.domain.length;
  return isRecord
    ? replaceEntries(
        value,
        value.domain,
        value.range.map((inner, index) => restoreConditions(symbols, inner, family.range[index])),
      )
    : value;
};

/** Whether value holds on the evaluation's path, deciding a condition it can't settle from the path's decisions. */
export const getTruth = (symbols: Symbols, value: Value, where: string): boolean => {
  if (typeof value === "boolean") return value;
  const symbolic = getSymbolic(symbols, value);
  if (symbolic?.kind !== "Boolean") {
    throw new TlaTypeScriptError(`tla-ts can't read ${where} as a boolean`);
  }
  if (symbolic.opposite !== undefined) return !getTruth(symbols, symbolic.opposite, where);
  const known = findTruth(symbols, symbolic);
  if (known !== undefined) return known;
  if (symbols.taken.length >= DECISION_LIMIT) {
    throw new TlaTypeScriptError(
      `tla-ts can't prove a step that takes more than ${DECISION_LIMIT} decisions`,
    );
  }
  const decided = symbols.path[symbols.taken.length] ?? true;
  const open = symbolic.bounds.filter((bound) => !isAtLeastZero(symbols, bound));
  const refuted = open.length === 1 ? open.map(getNegatedBound) : [];
  const bounds = decided ? symbolic.bounds : refuted;
  symbols.taken.push({ text: symbolic.text, value: decided, bounds });
  for (const bound of bounds) narrow(symbols, bound);
  return decided;
};

/** Assumes that value, where it is symbolic, lies in range, whose term is rangeText. */
export const assumeRange = (symbols: Symbols, value: Value, range: Interval, rangeText: string) => {
  if (getSymbolic(symbols, value) === undefined) return;
  const linear = getLinear(symbols, value);
  const text = getLinearText(linear);
  const bounds = [
    addLinear(linear, getConstant(range.low), -1),
    addLinear(getConstant(range.high), linear, -1),
  ].filter((bound) => !isAtLeastZero(symbols, bound));
  if (bounds.length === 0) return;
  if (bounds.some((bound) => isAtLeastZero(symbols, getNegatedBound(bound)))) {
    throw new TlaTypeScriptError(`tla-ts can't prove a path where ${text} leaves ${rangeText}`);
  }
  for (const bound of bounds) narrow(symbols, bound);
  symbols.assumed.push(`${wrap(text)} \\in ${rangeText}`);
};

const compare = (symbols: Symbols, operator: string, left: Value, right: Value): Value => {
  const leftLinear = getLinear(symbols, left);
  const rightLinear = getLinear(symbols, right);
  const isLeftSmaller = operator === "<" || operator === "<=";
  const difference = isLeftSmaller
    ? addLinear(rightLinear, leftLinear, -1)
    : addLinear(leftLinear, rightLinear, -1);
  const isStrict = operator === "<" || operator === ">";
  const bound = isStrict ? addLinear(difference, getConstant(1), -1) : difference;
  return bound.terms.length === 0
    ? bound.offset >= 0
    : createBoolean(
        symbols,
        `${wrap(getLinearText(leftLinear))} ${operator} ${wrap(getLinearText(rightLinear))}`,
        [bound],
        getVariables(symbols, [left, right]),
      );
};

const add = (symbols: Symbols, left: Value, right: Value, sign: number) =>
  createLinear(symbols, addLinear(getLinear(symbols, left), getLinear(symbols, right), sign));

const getBooleanText = (symbols: Symbols, value: Value) => {
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  const symbolic = getSymbolic(symbols, value);
  if (symbolic?.kind !== "Boolean")
    throw new TlaTypeScriptError("tla-ts can't read a symbolic value as a boolean");
  return symbolic.text;
};

const negate = (symbols: Symbols, value: Value): Value => {
  if (typeof value === "boolean") return !value;
  const symbolic = getSymbolic(symbols, value);
  if (symbolic?.kind !== "Boolean")
    throw new TlaTypeScriptError("tla-ts can't negate a symbolic value");
  if (symbolic.opposite !== undefined) return symbolic.opposite;
  const text = `~${wrap(symbolic.text)}`;
  return symbolic.bounds.length === 1
    ? createBoolean(symbols, text, symbolic.bounds.map(getNegatedBound), symbolic.variables)
    : addSymbol(symbols, { ...symbolic, text, bounds: [], opposite: value });
};

const conjoin = (symbols: Symbols, parts: readonly Value[]): Value => {
  if (parts.some((part) => part === false)) return false;
  const open = parts.filter((part) => part !== true);
  if (open.length === 0) return true;
  if (open.length === 1) return open[0];
  const bounds = open.map((part) => getBounds(symbols, part));
  return createBoolean(
    symbols,
    open.map((part) => wrap(getBooleanText(symbols, part))).join(" /\\ "),
    bounds.every((inner) => inner.length > 0) ? bounds.flat() : [],
    getVariables(symbols, open),
  );
};

const getBounds = (symbols: Symbols, value: Value) => {
  const symbolic = getSymbolic(symbols, value);
  return symbolic?.kind === "Boolean" ? symbolic.bounds : [];
};

const isKnownEqual = (symbols: Symbols, left: Linear, right: Linear) =>
  isAtLeastZero(symbols, addLinear(left, right, -1)) &&
  isAtLeastZero(symbols, addLinear(right, left, -1));

const getSequenceEquality = (symbols: Symbols, left: Value, right: Value): Value => {
  if (isSameValue(symbols, left, right)) return true;
  const [sequence, other] = [left, right].map((value) => getSymbolic(symbols, value));
  const symbolic = sequence ?? other;
  const concrete = sequence === undefined ? left : right;
  if (symbolic?.kind !== "Sequence" || getSequenceElements(concrete)?.length !== 0) {
    throw new TlaTypeScriptError("tla-ts can't compare a symbolic sequence with one but <<>>");
  }
  return getEquality(symbols, createLinear(symbols, getSequenceLength(symbolic)), 0);
};

const isLengthName = (units: readonly Value[] | undefined) =>
  units?.length === LENGTH_UNITS.length &&
  units.every((unit, index) => unit === LENGTH_UNITS[index]);

const separateDigits = (symbols: Symbols, index: Value) => {
  const range = { low: 0, high: 65_535 };
  assumeRange(symbols, index, range, getIntervalTerm(range));
  const text = `JsDigits(${getLinearText(getLinear(symbols, index))})`;
  symbols.reads.set(text, {
    value: addSymbol(symbols, { kind: "Digits", index }),
    facts: [`${text} # <<${LENGTH_UNITS.join(", ")}>>`],
    lemmas: ["JsArrayKeyUnnamed"],
    intervals: [],
    definitions: [],
    closed: [],
  });
};

const writeChosen = (choice: SymbolicChoice, option: ChoiceOption) =>
  `${choice.subject} = ${formatValue(option.name)}`;

/** What the text of choice is by each of its options, as a formula. */
export const getChoiceText = (choice: SymbolicChoice) =>
  choice.options
    .map(
      (option) =>
        `(${writeChosen(choice, option)} /\\ ${choice.text} = ${formatValue(option.value)})`,
    )
    .join(" \\/ ");

const getChoiceEquality = (symbols: Symbols, choice: SymbolicChoice, other: Value): Value => {
  const decisions = new Map(symbols.taken.map((decision) => [decision.text, decision.value]));
  const isTaken = (option: ChoiceOption) => decisions.get(writeChosen(choice, option)) === true;
  const chosen = choice.options.filter(isTaken);
  const open =
    chosen.length > 0
      ? chosen
      : choice.options.filter((option) => decisions.get(writeChosen(choice, option)) !== false);
  const matching = open.filter((option) => valuesEqual(option.value, other));
  if (matching.length === 0) return false;
  return open.length === 1
    ? true
    : addSymbol(symbols, {
        kind: "Boolean",
        text: writeChosen(choice, matching[0]),
        bounds: [],
        variables: [],
        opposite: undefined,
      });
};

/** Whether left equals right: a boolean where the values settle it, else a symbolic boolean. */
export const getEquality = (symbols: Symbols, left: Value, right: Value): Value => {
  if (left === right) return true;
  const leftSymbolic = getSymbolic(symbols, left);
  const rightSymbolic = getSymbolic(symbols, right);
  if (leftSymbolic !== undefined || rightSymbolic !== undefined) {
    const kind = (leftSymbolic ?? rightSymbolic)?.kind;
    if (leftSymbolic?.kind === "Choice" || rightSymbolic?.kind === "Choice") {
      if (isSameValue(symbols, left, right)) return true;
      if (leftSymbolic?.kind === "Choice" && rightSymbolic === undefined) {
        return getChoiceEquality(symbols, leftSymbolic, right);
      }
      if (rightSymbolic?.kind === "Choice" && leftSymbolic === undefined) {
        return getChoiceEquality(symbols, rightSymbolic, left);
      }
      throw new TlaTypeScriptError("tla-ts can't compare a choice with another symbolic value");
    }
    if (kind === "Text") throw new TlaTypeScriptError("tla-ts can't compare the text of a symbol");
    if (kind === "Pages") {
      if (isSameValue(symbols, left, right)) return true;
      throw new TlaTypeScriptError("tla-ts can't compare a heap that a loop's iterations grow");
    }
    if (leftSymbolic?.kind === "Opaque" || rightSymbolic?.kind === "Opaque") {
      if (isSameValue(symbols, left, right)) return true;
      const opaque = leftSymbolic?.kind === "Opaque" ? leftSymbolic : rightSymbolic;
      const isEmpty = opaque?.kind === "Opaque" ? opaque.isEmpty : undefined;
      if (isEmpty !== undefined && (isEmptyValue(left) || isEmptyValue(right))) return isEmpty;
      throw new TlaTypeScriptError("tla-ts can't compare a value that a loop's iterations change");
    }
    if (kind === "Sequence") return getSequenceEquality(symbols, left, right);
    if (kind === "Properties" || kind === "Digits") {
      if (isSameValue(symbols, left, right)) return true;
      const digits = leftSymbolic ?? rightSymbolic;
      const units = getSequenceElements(leftSymbolic === undefined ? left : right);
      if (digits?.kind === "Digits" && isLengthName(units)) {
        separateDigits(symbols, digits.index);
        return false;
      }
      throw new TlaTypeScriptError("tla-ts can't compare the properties of a symbolic array");
    }
    if (kind === "Integer") {
      if (typeof left !== "number" && leftSymbolic?.kind !== "Integer") return false;
      if (typeof right !== "number" && rightSymbolic?.kind !== "Integer") return false;
      const difference = addLinear(getLinear(symbols, left), getLinear(symbols, right), -1);
      return difference.terms.length === 0
        ? difference.offset === 0
        : createBoolean(
            symbols,
            `${wrap(getLinearText(getLinear(symbols, left)))} = ${wrap(getLinearText(getLinear(symbols, right)))}`,
            [difference, addLinear(getConstant(0), difference, -1)],
            getVariables(symbols, [left, right]),
          );
    }
    if (typeof left !== "boolean" && leftSymbolic?.kind !== "Boolean") return false;
    if (typeof right !== "boolean" && rightSymbolic?.kind !== "Boolean") return false;
    if (typeof left === "boolean") return left ? right : negate(symbols, right);
    if (typeof right === "boolean") return right ? left : negate(symbols, left);
    const leftBounds = getBounds(symbols, left);
    const rightBounds = getBounds(symbols, right);
    if (
      leftBounds.length > 0 &&
      leftBounds.length === rightBounds.length &&
      leftBounds.every((bound, index) => isKnownEqual(symbols, bound, rightBounds[index]))
    ) {
      return true;
    }
    return createBoolean(
      symbols,
      `${wrap(getBooleanText(symbols, left))} <=> ${wrap(getBooleanText(symbols, right))}`,
      [],
      getVariables(symbols, [left, right]),
    );
  }
  if (
    typeof left !== "object" ||
    typeof right !== "object" ||
    left.kind !== "Function" ||
    right.kind !== "Function" ||
    left.domain.length !== right.domain.length
  ) {
    return valuesEqual(left, right);
  }
  if (left.domain.some((key, index) => !valuesEqual(key, right.domain[index]))) return false;
  const intervals = symbols.intervals;
  const known = symbols.known;
  const parts: Value[] = [];
  for (let index = 0; index < left.domain.length; index++) {
    const part = getEquality(symbols, left.range[index], right.range[index]);
    parts.push(part);
    if (part === false) break;
    const bounds = getBounds(symbols, part);
    if (bounds.length === 0) continue;
    symbols.intervals = new Map(symbols.intervals);
    symbols.known = [...symbols.known];
    for (const bound of bounds) narrow(symbols, bound);
  }
  symbols.intervals = intervals;
  symbols.known = known;
  return conjoin(symbols, parts);
};

const ARITHMETIC = new Set(["+", "-", "*", "\\div", "<", "<=", ">", ">="]);

const multiply = (symbols: Symbols, left: Value, right: Value) => {
  const factor = typeof left === "number" ? left : right;
  if (typeof factor !== "number") {
    throw new TlaTypeScriptError("tla-ts can't multiply two symbolic integers");
  }
  const linear = getLinear(symbols, typeof left === "number" ? right : left);
  return createLinear(symbols, addLinear(getConstant(0), linear, factor));
};

const divide = (symbols: Symbols, left: Value, divisor: Value) => {
  if (typeof divisor !== "number" || divisor <= 0) {
    throw new TlaTypeScriptError("tla-ts can't divide by a symbolic integer");
  }
  const linear = getLinear(symbols, left);
  const quotient = getVariableLinear(`(${wrap(getLinearText(linear))} \\div ${divisor})`);
  const remainder = addLinear(linear, quotient, -divisor);
  const variable = quotient.terms[0].variable;
  if (!symbols.intervals.has(variable)) {
    symbols.intervals.set(variable, {
      low: Math.floor(getLow(symbols, linear) / divisor),
      high: Math.floor(-getLow(symbols, addLinear(getConstant(0), linear, -1)) / divisor),
    });
    narrow(symbols, remainder);
    narrow(symbols, addLinear(getConstant(divisor - 1), remainder, -1));
  }
  return createLinear(symbols, quotient);
};

const getNumber = (number: number) => (number < 0 ? `(${number})` : String(number));

/** The TLA+ range of interval. */
export const getIntervalTerm = (interval: Interval) =>
  `${getNumber(interval.low)}..${getNumber(interval.high)}`;

/** Whether a value that holds symbols equals no member of set, or undefined where neither holds any. */
const getAbsence = (symbols: Symbols, value: Value, set: Value) =>
  typeof set === "object" &&
  set.kind === "Set" &&
  (hasSymbols(symbols, value) || hasSymbols(symbols, set))
    ? conjoin(
        symbols,
        set.elements.map((element) => negate(symbols, getEquality(symbols, value, element))),
      )
    : undefined;

/** The value of a builtin operator on values that hold symbols, or undefined where its arguments hold none. */
export const applySymbolic = (symbols: Symbols, name: string, values: readonly Value[]) => {
  if (name === "=" || name === "#") {
    const equality = getEquality(symbols, values[0], values[1]);
    return name === "=" ? equality : negate(symbols, equality);
  }
  if (name === "ToString") {
    return hasSymbols(symbols, values[0])
      ? addSymbol(symbols, { kind: "Text", value: values[0] })
      : undefined;
  }
  const symbolic = values.map((value) => getSymbolic(symbols, value));
  if ((name === "\\in" || name === "\\notin") && symbolic[0] === undefined) {
    const isAbsent = getAbsence(symbols, values[0], values[1]);
    return isAbsent === undefined || name === "\\notin" ? isAbsent : negate(symbols, isAbsent);
  }
  if (symbolic.every((entry) => entry === undefined)) return undefined;
  if (name === "~") return negate(symbols, values[0]);
  if (name === "-.") {
    return createLinear(symbols, addLinear(getConstant(0), getLinear(symbols, values[0]), -1));
  }
  if (!ARITHMETIC.has(name) || values.length !== 2) {
    throw new TlaTypeScriptError(`tla-ts can't apply ${name} to a symbolic value`);
  }
  if (name === "+" || name === "-")
    return add(symbols, values[0], values[1], name === "+" ? 1 : -1);
  if (name === "*") return multiply(symbols, values[0], values[1]);
  if (name === "\\div") return divide(symbols, values[0], values[1]);
  return compare(symbols, name, values[0], values[1]);
};

/** Whether value is JS.tla's Empty, a completion with no value. */
export const isEmptyValue = (value: Value) =>
  typeof value === "object" && value.kind === "ModelValue" && value.name === "Empty";

/** The TLA+ formula that linear is at least 0. */
export const getBoundText = (linear: Linear) => {
  const negative = {
    terms: linear.terms
      .filter((term) => term.coefficient < 0)
      .map((term) => ({ variable: term.variable, coefficient: -term.coefficient })),
    offset: 0,
  };
  const positive = linear.terms.filter((term) => term.coefficient > 0);
  return positive.length === 0
    ? `${getLinearText(negative)} <= ${wrap(String(linear.offset))}`
    : `${getLinearText({ terms: positive, offset: 0 })} >= ${wrap(getLinearText({ ...negative, offset: -linear.offset }))}`;
};

const getBoundsText = (bounds: readonly Linear[]) => {
  const first = bounds[0];
  if (bounds.length !== 2 || !isSameLinear(first, addLinear(getConstant(0), bounds[1], -1))) {
    return bounds.map((bound) => wrap(getBoundText(bound))).join(" /\\ ");
  }
  const getSide = (sign: number) => ({
    terms: first.terms
      .filter((term) => term.coefficient * sign > 0)
      .map((term) => ({ variable: term.variable, coefficient: term.coefficient * sign })),
    offset: first.offset * sign > 0 ? first.offset * sign : 0,
  });
  return `${wrap(getLinearText(getSide(1)))} = ${wrap(getLinearText(getSide(-1)))}`;
};

/** The boolean of a condition that a path decided, where bounds are the sums that it makes at least 0. */
export const createCondition = (symbols: Symbols, text: string, bounds: readonly Linear[]) =>
  createBoolean(
    symbols,
    text,
    bounds,
    bounds.flatMap((bound) => bound.terms.map((term) => term.variable)),
  );

/** The boolean that says each of bounds is at least 0. */
export const createBound = (symbols: Symbols, bounds: readonly Linear[]) =>
  createCondition(symbols, getBoundsText(bounds), bounds);

const getReplacedIntegers = (symbols: Symbols, replaced: ReadonlyMap<string, Value>) =>
  new Map(
    [...replaced].flatMap((entry): [string, Linear][] => {
      const linear = findLinear(symbols, entry[1]);
      if (linear !== undefined) return [[entry[0], linear]];
      const symbolic = getSymbolic(symbols, entry[1]);
      return symbolic?.kind === "Sequence"
        ? [[`Len(${entry[0]})`, getSequenceLength(symbolic)]]
        : [];
    }),
  );

/** value with replacement in place of variable in each symbol, and replaced giving the value in place of each symbol whose text is its key. */
export const substituteValue = (
  symbols: Symbols,
  value: Value,
  variable: string,
  replacement: Linear,
  replaced: ReadonlyMap<string, Value> = new Map(),
): Value => {
  const integers = getReplacedIntegers(symbols, replaced);
  const replacementText = getLinearText(replacement);
  const rename = (text: string) => substituteText(text, variable, replacementText);
  const replaceLinear = (linear: Linear) =>
    substituteLinear(linear, variable, replacement, integers);
  const replaceBoolean = (symbol: Value, symbolic: SymbolicBoolean): Value => {
    if (symbolic.opposite !== undefined) return negate(symbols, substitute(symbolic.opposite));
    if (symbolic.bounds.length === 0) {
      const text = rename(symbolic.text);
      const variables = symbolic.variables.map(rename);
      return text === symbolic.text ? symbol : addSymbol(symbols, { ...symbolic, text, variables });
    }
    const bounds = symbolic.bounds.map(replaceLinear);
    if (bounds.every((bound, index) => isSameLinear(bound, symbolic.bounds[index]))) return symbol;
    if (bounds.every((bound) => bound.terms.length === 0)) {
      return bounds.every((bound) => bound.offset >= 0);
    }
    return [...integers.keys()].some((text) => symbolic.text.includes(text))
      ? createBound(symbols, bounds)
      : createBoolean(symbols, rename(symbolic.text), bounds, symbolic.variables.map(rename));
  };
  const replaceSequence = (symbol: Value, symbolic: SymbolicSequence) => {
    const source = rename(symbolic.source);
    const added = symbolic.added.map(substitute);
    return source === symbolic.source &&
      added.every((inner, index) => inner === symbolic.added[index])
      ? symbol
      : addSymbol(symbols, { ...symbolic, source, size: rename(symbolic.size), added });
  };
  const replaceChoice = (symbol: Value, symbolic: SymbolicChoice) => {
    const text = rename(symbolic.text);
    return text === symbolic.text
      ? symbol
      : addSymbol(symbols, { ...symbolic, text, subject: rename(symbolic.subject) });
  };
  const replacePages = (symbol: Value, symbolic: SymbolicPages) => {
    const front = substitute(symbolic.front);
    const runs = symbolic.runs.map((run) => {
      if (run.gap !== undefined && substitute(run.gap.sequence) !== run.gap.sequence) {
        throw new TlaTypeScriptError(
          "tla-ts can't prove a loop that converts a sequence it changes",
        );
      }
      return { ...run, start: substitute(run.start), entries: run.entries.map(substitute) };
    });
    const isKept = runs.every((run, index) => {
      const before = symbolic.runs[index];
      return (
        run.start === before.start &&
        run.entries.every((entry, position) => entry === before.entries[position])
      );
    });
    return isKept && front === symbolic.front
      ? symbol
      : addSymbol(symbols, { kind: "Pages", front, runs });
  };
  const replaceSymbol = (symbol: Value, symbolic: Symbolic): Value => {
    if (symbolic.kind === "Pages") return replacePages(symbol, symbolic);
    if (symbolic.kind === "Text") {
      const inner = substitute(symbolic.value);
      return inner === symbolic.value ? symbol : addSymbol(symbols, { kind: "Text", value: inner });
    }
    if (symbolic.kind === "Digits") {
      const index = substitute(symbolic.index);
      return index === symbolic.index ? symbol : addSymbol(symbols, { kind: "Digits", index });
    }
    if (symbolic.kind === "Properties") {
      const elements = substitute(symbolic.elements);
      const named = substitute(symbolic.named);
      return elements === symbolic.elements && named === symbolic.named
        ? symbol
        : addSymbol(symbols, { kind: "Properties", elements, named });
    }
    if (symbolic.kind === "Integer") {
      const linear = replaceLinear(symbolic.linear);
      return isSameLinear(linear, symbolic.linear) ? symbol : createLinear(symbols, linear);
    }
    const known = replaced.get(symbolic.kind === "Sequence" ? symbolic.source : symbolic.text);
    if (known !== undefined) return known;
    if (symbolic.kind === "Boolean") return replaceBoolean(symbol, symbolic);
    if (symbolic.kind === "Sequence") return replaceSequence(symbol, symbolic);
    if (symbolic.kind === "Choice") return replaceChoice(symbol, symbolic);
    const text = rename(symbolic.text);
    return text === symbolic.text ? symbol : addSymbol(symbols, { ...symbolic, text });
  };
  const substitute = (inner: Value): Value => {
    if (typeof inner !== "object") return inner;
    const symbolic = getSymbolic(symbols, inner);
    if (symbolic !== undefined) return replaceSymbol(inner, symbolic);
    if (inner.kind === "Set") {
      const elements = inner.elements.map(substitute);
      return elements.every((element, index) => element === inner.elements[index])
        ? inner
        : createSet(elements);
    }
    return inner.kind === "Function"
      ? replaceEntries(inner, inner.domain.map(substitute), inner.range.map(substitute))
      : inner;
  };
  return substitute(value);
};

/** value with the keys domain and the entries range, or value itself where they are its own. */
export const replaceEntries = (
  value: Extract<Value, { kind: "Function" }>,
  domain: Value[],
  range: Value[],
) => {
  const isDomainKept = domain.every((key, index) => key === value.domain[index]);
  if (isDomainKept && range.every((inner, index) => inner === value.range[index])) return value;
  const replaced = setFunctionClass(
    isDomainKept
      ? createSortedFunction(domain, range)
      : createFunction(domain.map((key, index) => [key, range[index]])),
    value.functionClass,
  );
  replaced.shape = value.shape;
  return replaced;
};

/** Whether two values are the same, reading symbols by what they mean rather than their text. */
export const isSameValue = (symbols: Symbols, left: Value, right: Value): boolean => {
  if (left === right) return true;
  const leftSymbolic = getSymbolic(symbols, left);
  const rightSymbolic = getSymbolic(symbols, right);
  if (leftSymbolic !== undefined || rightSymbolic !== undefined) {
    if (leftSymbolic === undefined || rightSymbolic === undefined) return false;
    if (leftSymbolic.kind === "Integer" && rightSymbolic.kind === "Integer") {
      return isSameLinear(leftSymbolic.linear, rightSymbolic.linear);
    }
    if (leftSymbolic.kind === "Boolean" && rightSymbolic.kind === "Boolean") {
      const rightBounds = rightSymbolic.bounds;
      return leftSymbolic.bounds.length > 0 && leftSymbolic.bounds.length === rightBounds.length
        ? leftSymbolic.bounds.every((bound, index) => isSameLinear(bound, rightBounds[index]))
        : leftSymbolic.text === rightSymbolic.text;
    }
    if (leftSymbolic.kind === "Opaque" && rightSymbolic.kind === "Opaque") {
      return leftSymbolic.text === rightSymbolic.text;
    }
    if (leftSymbolic.kind === "Choice" && rightSymbolic.kind === "Choice") {
      return leftSymbolic.text === rightSymbolic.text;
    }
    if (leftSymbolic.kind === "Text" && rightSymbolic.kind === "Text") {
      return isSameValue(symbols, leftSymbolic.value, rightSymbolic.value);
    }
    if (leftSymbolic.kind === "Digits" && rightSymbolic.kind === "Digits") {
      return isSameValue(symbols, leftSymbolic.index, rightSymbolic.index);
    }
    if (leftSymbolic.kind === "Properties" && rightSymbolic.kind === "Properties") {
      return (
        isSameValue(symbols, leftSymbolic.elements, rightSymbolic.elements) &&
        isSameValue(symbols, leftSymbolic.named, rightSymbolic.named)
      );
    }
    if (leftSymbolic.kind === "Pages" && rightSymbolic.kind === "Pages") {
      return (
        isSameValue(symbols, leftSymbolic.front, rightSymbolic.front) &&
        leftSymbolic.runs.length === rightSymbolic.runs.length &&
        leftSymbolic.runs.every((run, index) => {
          const other = rightSymbolic.runs[index];
          return (
            run.gap === other.gap &&
            isSameValue(symbols, run.start, other.start) &&
            run.entries.length === other.entries.length &&
            run.entries.every((entry, position) =>
              isSameValue(symbols, entry, other.entries[position]),
            )
          );
        })
      );
    }
    if (leftSymbolic.kind === "Sequence" && rightSymbolic.kind === "Sequence") {
      const added = rightSymbolic.added;
      return (
        leftSymbolic.source === rightSymbolic.source &&
        leftSymbolic.dropped === rightSymbolic.dropped &&
        leftSymbolic.added.length === added.length &&
        leftSymbolic.added.every((inner, index) => isSameValue(symbols, inner, added[index]))
      );
    }
    return false;
  }
  if (typeof left !== "object" || typeof right !== "object") {
    return typeof left === typeof right && valuesEqual(left, right);
  }
  if (left.kind === "Function" && right.kind === "Function") {
    return (
      left.domain.length === right.domain.length &&
      left.domain.every((key, index) => isSameValue(symbols, key, right.domain[index])) &&
      left.range.every((inner, index) => isSameValue(symbols, inner, right.range[index]))
    );
  }
  if (left.kind === "Set" && right.kind === "Set") {
    return (
      left.elements.length === right.elements.length &&
      left.elements.every((element, index) => isSameValue(symbols, element, right.elements[index]))
    );
  }
  const isIncomparable = (left.kind === "Function") !== (right.kind === "Function");
  return !isIncomparable && valuesEqual(left, right);
};
