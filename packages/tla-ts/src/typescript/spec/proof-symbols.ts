import { TlaTypeScriptError } from "../../errors";
import {
  createFunction,
  createModelValue,
  createSet,
  createSortedFunction,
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

/** A symbolic boolean, with the sum that it says is at least 0 where that is known. */
export interface SymbolicBoolean {
  kind: "Boolean";
  text: string;
  bound: Linear | undefined;
  variables: readonly string[];
}

/** The text that ToString gives of a value that holds symbols. */
export interface SymbolicText {
  kind: "Text";
  value: Value;
}

export type Symbolic = SymbolicInteger | SymbolicBoolean | SymbolicText;

export interface Interval {
  low: number;
  high: number;
}

/** A condition that a path of an evaluation took. */
export interface Decision {
  text: string;
  value: boolean;
  /** The sum that the decision makes at least 0, where it is a bound. */
  bound: Linear | undefined;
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
}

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

/** linear with replacement in place of variable. */
export const substituteLinear = (linear: Linear, variable: string, replacement: Linear) => {
  const coefficient = linear.terms.find((term) => term.variable === variable)?.coefficient;
  return coefficient === undefined
    ? linear
    : addLinear(
        addLinear(linear, getVariableLinear(variable), -coefficient),
        replacement,
        coefficient,
      );
};

export const createSymbols = (): Symbols => ({
  table: new Map(),
  intervals: new Map(),
  path: [],
  taken: [],
  assumed: [],
  known: [],
  facts: [],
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
  symbols.intervals = new Map(intervals);
};

const addSymbol = (symbols: Symbols, symbolic: Symbolic) => {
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

/** The variables of the symbols in values. */
export const getVariables = (symbols: Symbols, values: readonly Value[]) => {
  const variables = new Set<string>();
  const seen = new Set<Value>();
  const visit = (value: Value) => {
    if (typeof value !== "object" || seen.has(value)) return;
    seen.add(value);
    const symbolic = getSymbolic(symbols, value);
    if (symbolic?.kind === "Integer") {
      for (const term of symbolic.linear.terms) variables.add(term.variable);
    }
    if (symbolic?.kind === "Boolean") {
      for (const variable of symbolic.variables) variables.add(variable);
    }
    if (symbolic?.kind === "Text") visit(symbolic.value);
    if (value.kind === "Set") for (const element of value.elements) visit(element);
    if (value.kind !== "Function") return;
    for (const key of value.domain) visit(key);
    for (const inner of value.range) visit(inner);
  };
  for (const value of values) visit(value);
  return [...variables];
};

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
  bound: Linear | undefined,
  variables: readonly string[],
): Value => {
  const decided = bound === undefined ? undefined : getBoundTruth(symbols, bound);
  return decided ?? addSymbol(symbols, { kind: "Boolean", text, bound, variables });
};

const getLow = (symbols: Symbols, linear: Linear) =>
  linear.terms.reduce((sum, term) => {
    const interval = symbols.intervals.get(term.variable) ?? EVERY_INTEGER;
    return sum + term.coefficient * (term.coefficient > 0 ? interval.low : interval.high);
  }, linear.offset);

/** Whether the path makes linear at least 0, by its variables' ranges and at most one sum that it knows. */
export const isAtLeastZero = (symbols: Symbols, linear: Linear) =>
  getLow(symbols, linear) >= 0 ||
  symbols.known.some((known) => getLow(symbols, addLinear(linear, known, -1)) >= 0);

const getNegatedBound = (bound: Linear) => addLinear(getConstant(-1), bound, -1);

const getBoundTruth = (symbols: Symbols, bound: Linear) => {
  if (isAtLeastZero(symbols, bound)) return true;
  return isAtLeastZero(symbols, getNegatedBound(bound)) ? false : undefined;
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

/** Whether value holds on the evaluation's path, deciding a condition it can't settle from the path's decisions. */
export const getTruth = (symbols: Symbols, value: Value, where: string): boolean => {
  if (typeof value === "boolean") return value;
  const symbolic = getSymbolic(symbols, value);
  if (symbolic?.kind !== "Boolean") {
    throw new TlaTypeScriptError(`tla-ts can't read ${where} as a boolean`);
  }
  const bound = symbolic.bound;
  const known =
    (bound === undefined ? undefined : getBoundTruth(symbols, bound)) ??
    symbols.taken.find((decision) => decision.text === symbolic.text)?.value;
  if (known !== undefined) return known;
  const decided = symbols.path[symbols.taken.length] ?? true;
  const made = bound === undefined || decided ? bound : getNegatedBound(bound);
  symbols.taken.push({ text: symbolic.text, value: decided, bound: made });
  if (made !== undefined) narrow(symbols, made);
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
        bound,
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
  return createBoolean(
    symbols,
    `~${wrap(symbolic.text)}`,
    symbolic.bound === undefined ? undefined : getNegatedBound(symbolic.bound),
    symbolic.variables,
  );
};

const conjoin = (symbols: Symbols, parts: readonly Value[]): Value => {
  if (parts.some((part) => part === false)) return false;
  const open = parts.filter((part) => part !== true);
  if (open.length === 0) return true;
  if (open.length === 1) return open[0];
  return createBoolean(
    symbols,
    open.map((part) => wrap(getBooleanText(symbols, part))).join(" /\\ "),
    undefined,
    getVariables(symbols, open),
  );
};

/** Whether left equals right: a boolean where the values settle it, else a symbolic boolean. */
export const getEquality = (symbols: Symbols, left: Value, right: Value): Value => {
  if (left === right) return true;
  const leftSymbolic = getSymbolic(symbols, left);
  const rightSymbolic = getSymbolic(symbols, right);
  if (leftSymbolic !== undefined || rightSymbolic !== undefined) {
    const kind = (leftSymbolic ?? rightSymbolic)?.kind;
    if (kind === "Text") throw new TlaTypeScriptError("tla-ts can't compare the text of a symbol");
    if (kind === "Integer") {
      if (typeof left !== "number" && leftSymbolic?.kind !== "Integer") return false;
      if (typeof right !== "number" && rightSymbolic?.kind !== "Integer") return false;
      const lower = compare(symbols, "<=", left, right);
      const upper = compare(symbols, ">=", left, right);
      return conjoin(symbols, [lower, upper]);
    }
    if (typeof left !== "boolean" && leftSymbolic?.kind !== "Boolean") return false;
    if (typeof right !== "boolean" && rightSymbolic?.kind !== "Boolean") return false;
    return createBoolean(
      symbols,
      `${wrap(getBooleanText(symbols, left))} <=> ${wrap(getBooleanText(symbols, right))}`,
      undefined,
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
  const parts: Value[] = [];
  for (let index = 0; index < left.domain.length; index++) {
    if (!valuesEqual(left.domain[index], right.domain[index])) return false;
    const part = getEquality(symbols, left.range[index], right.range[index]);
    if (part === false) return false;
    parts.push(part);
  }
  return conjoin(symbols, parts);
};

const ARITHMETIC = new Set(["+", "-", "<", "<=", ">", ">="]);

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
  if (symbolic.every((entry) => entry === undefined)) return undefined;
  if (name === "~") return negate(symbols, values[0]);
  if ((name === "\\in" || name === "\\notin") && symbolic[0] === undefined) return undefined;
  if (name === "-.") {
    return createLinear(symbols, addLinear(getConstant(0), getLinear(symbols, values[0]), -1));
  }
  if (!ARITHMETIC.has(name) || values.length !== 2) {
    throw new TlaTypeScriptError(`tla-ts can't apply ${name} to a symbolic value`);
  }
  if (name === "+" || name === "-")
    return add(symbols, values[0], values[1], name === "+" ? 1 : -1);
  return compare(symbols, name, values[0], values[1]);
};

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

/** value with replacement in place of variable in each symbol. */
export const substituteValue = (
  symbols: Symbols,
  value: Value,
  variable: string,
  replacement: Linear,
): Value => {
  if (typeof value !== "object") return value;
  const substitute = (inner: Value) => substituteValue(symbols, inner, variable, replacement);
  if (value.kind === "ModelValue") {
    const symbolic = getSymbolic(symbols, value);
    if (symbolic === undefined || !getVariables(symbols, [value]).includes(variable)) return value;
    if (symbolic.kind === "Text") {
      return addSymbol(symbols, { kind: "Text", value: substitute(symbolic.value) });
    }
    if (symbolic.kind === "Integer") {
      return createLinear(symbols, substituteLinear(symbolic.linear, variable, replacement));
    }
    if (symbolic.bound === undefined) {
      throw new TlaTypeScriptError(
        `tla-ts can't replace ${variable} in ${symbolic.text}, since it isn't a bound`,
      );
    }
    const bound = substituteLinear(symbolic.bound, variable, replacement);
    return bound.terms.length === 0
      ? bound.offset >= 0
      : createBoolean(
          symbols,
          getBoundText(bound),
          bound,
          bound.terms.map((term) => term.variable),
        );
  }
  if (value.kind === "Set") {
    const elements = value.elements.map(substitute);
    return elements.every((element, index) => element === value.elements[index])
      ? value
      : createSet(elements);
  }
  return value.kind === "Function"
    ? replaceEntries(value, value.domain.map(substitute), value.range.map(substitute))
    : value;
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
      return leftSymbolic.bound !== undefined && rightSymbolic.bound !== undefined
        ? isSameLinear(leftSymbolic.bound, rightSymbolic.bound)
        : leftSymbolic.text === rightSymbolic.text;
    }
    if (leftSymbolic.kind === "Text" && rightSymbolic.kind === "Text") {
      return isSameValue(symbols, leftSymbolic.value, rightSymbolic.value);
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
