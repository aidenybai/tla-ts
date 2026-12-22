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

interface Affine {
  variable: string;
  offset: number;
}

interface Bound {
  variable: string;
  /** Whether the bound is a floor, variable >= value, rather than a ceiling, variable <= value. */
  isLow: boolean;
  value: number;
}

/** A symbolic integer, affine in one variable where that is known. */
export interface SymbolicInteger {
  kind: "Integer";
  text: string;
  affine: Affine | undefined;
  variables: readonly string[];
}

/** A symbolic boolean, a bound on one variable where that is known. */
export interface SymbolicBoolean {
  kind: "Boolean";
  text: string;
  bound: Bound | undefined;
  variables: readonly string[];
}

export type Symbolic = SymbolicInteger | SymbolicBoolean;

export interface Interval {
  low: number;
  high: number;
}

/** A condition that a path of an evaluation took. */
export interface Decision {
  text: string;
  value: boolean;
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
}

const getAffineText = (affine: Affine) =>
  affine.offset === 0
    ? affine.variable
    : `${affine.variable} ${affine.offset > 0 ? "+" : "-"} ${Math.abs(affine.offset)}`;

export const createSymbols = (): Symbols => ({
  table: new Map(),
  intervals: new Map(),
  path: [],
  taken: [],
  assumed: [],
});

/** Starts an evaluation of one path: the decisions to take and the ranges its variables start in. */
export const startPath = (
  symbols: Symbols,
  path: readonly boolean[],
  intervals: ReadonlyMap<string, Interval>,
) => {
  symbols.path = path;
  symbols.taken = [];
  symbols.assumed = [];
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

export const createInteger = (symbols: Symbols, variable: string, offset = 0) => {
  const affine = { variable, offset };
  return addSymbol(symbols, {
    kind: "Integer",
    text: getAffineText(affine),
    affine,
    variables: [variable],
  });
};

const getVariables = (symbols: Symbols, values: readonly Value[]) => [
  ...new Set(values.flatMap((value) => getSymbolic(symbols, value)?.variables ?? [])),
];

const getIntegerText = (symbols: Symbols, value: Value) => {
  if (typeof value === "number") return String(value);
  const symbolic = getSymbolic(symbols, value);
  if (symbolic?.kind !== "Integer")
    throw new TlaTypeScriptError("tla-ts can't read a symbolic value as an integer");
  return symbolic.text;
};

const getAffine = (symbols: Symbols, value: Value): Affine | number | undefined => {
  if (typeof value === "number") return value;
  const symbolic = getSymbolic(symbols, value);
  return symbolic?.kind === "Integer" ? symbolic.affine : undefined;
};

const wrap = (text: string) => (/^[\w.]+$/.test(text) ? text : `(${text})`);

const createBoolean = (
  symbols: Symbols,
  text: string,
  bound: Bound | undefined,
  variables: readonly string[],
): Value => {
  if (bound !== undefined) {
    const decided = getBoundTruth(symbols, bound);
    if (decided !== undefined) return decided;
  }
  return addSymbol(symbols, { kind: "Boolean", text, bound, variables });
};

const getBoundTruth = (symbols: Symbols, bound: Bound) => {
  const interval = symbols.intervals.get(bound.variable);
  if (interval === undefined) return undefined;
  if (bound.isLow) {
    if (interval.low >= bound.value) return true;
    if (interval.high < bound.value) return false;
    return undefined;
  }
  if (interval.high <= bound.value) return true;
  if (interval.low > bound.value) return false;
  return undefined;
};

const getNegatedBound = (bound: Bound): Bound => ({
  variable: bound.variable,
  isLow: !bound.isLow,
  value: bound.isLow ? bound.value - 1 : bound.value + 1,
});

const narrow = (symbols: Symbols, bound: Bound) => {
  const interval = symbols.intervals.get(bound.variable) ?? {
    low: Number.NEGATIVE_INFINITY,
    high: Number.POSITIVE_INFINITY,
  };
  symbols.intervals.set(
    bound.variable,
    bound.isLow
      ? { low: Math.max(interval.low, bound.value), high: interval.high }
      : { low: interval.low, high: Math.min(interval.high, bound.value) },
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
  symbols.taken.push({ text: symbolic.text, value: decided });
  if (bound !== undefined) narrow(symbols, decided ? bound : getNegatedBound(bound));
  return decided;
};

/** Assumes that value, where it is symbolic, lies in range, whose term is rangeText, narrowing its variable to match. */
export const assumeRange = (symbols: Symbols, value: Value, range: Interval, rangeText: string) => {
  const symbolic = getSymbolic(symbols, value);
  if (symbolic === undefined) return;
  if (symbolic.kind !== "Integer" || symbolic.affine === undefined) {
    throw new TlaTypeScriptError(`tla-ts can't bound ${symbolic.text}, since it isn't affine`);
  }
  const affine = symbolic.affine;
  const interval = symbols.intervals.get(affine.variable) ?? {
    low: Number.NEGATIVE_INFINITY,
    high: Number.POSITIVE_INFINITY,
  };
  const low = Math.max(interval.low, range.low - affine.offset);
  const high = Math.min(interval.high, range.high - affine.offset);
  if (low === interval.low && high === interval.high) return;
  if (low > high) {
    throw new TlaTypeScriptError(
      `tla-ts can't prove a path where ${symbolic.text} leaves ${rangeText}`,
    );
  }
  symbols.intervals.set(affine.variable, { low, high });
  symbols.assumed.push(`${wrap(symbolic.text)} \\in ${rangeText}`);
};

const compare = (symbols: Symbols, operator: string, left: Value, right: Value): Value => {
  const leftAffine = getAffine(symbols, left);
  const rightAffine = getAffine(symbols, right);
  const text = `${wrap(getIntegerText(symbols, left))} ${operator} ${wrap(getIntegerText(symbols, right))}`;
  const isStrict = operator === "<" || operator === ">";
  const isLeftSmaller = operator === "<" || operator === "<=";
  if (typeof leftAffine === "object" && typeof rightAffine === "number") {
    const limit = rightAffine - leftAffine.offset;
    return createBoolean(
      symbols,
      text,
      {
        variable: leftAffine.variable,
        isLow: !isLeftSmaller,
        value: isStrict ? (isLeftSmaller ? limit - 1 : limit + 1) : limit,
      },
      [leftAffine.variable],
    );
  }
  if (typeof leftAffine === "number" && typeof rightAffine === "object") {
    const limit = leftAffine - rightAffine.offset;
    return createBoolean(
      symbols,
      text,
      {
        variable: rightAffine.variable,
        isLow: isLeftSmaller,
        value: isStrict ? (isLeftSmaller ? limit + 1 : limit - 1) : limit,
      },
      [rightAffine.variable],
    );
  }
  if (
    typeof leftAffine === "object" &&
    typeof rightAffine === "object" &&
    leftAffine.variable === rightAffine.variable
  ) {
    const difference = leftAffine.offset - rightAffine.offset;
    return isLeftSmaller
      ? isStrict
        ? difference < 0
        : difference <= 0
      : isStrict
        ? difference > 0
        : difference >= 0;
  }
  return createBoolean(symbols, text, undefined, getVariables(symbols, [left, right]));
};

const add = (symbols: Symbols, left: Value, right: Value, sign: number): Value => {
  const leftAffine = getAffine(symbols, left);
  const rightAffine = getAffine(symbols, right);
  if (typeof leftAffine === "object" && typeof rightAffine === "number") {
    return createInteger(symbols, leftAffine.variable, leftAffine.offset + sign * rightAffine);
  }
  if (typeof leftAffine === "number" && typeof rightAffine === "object" && sign > 0) {
    return add(symbols, right, left, 1);
  }
  if (
    typeof leftAffine === "object" &&
    typeof rightAffine === "object" &&
    leftAffine.variable === rightAffine.variable &&
    sign < 0
  ) {
    return leftAffine.offset - rightAffine.offset;
  }
  return addSymbol(symbols, {
    kind: "Integer",
    text: `${wrap(getIntegerText(symbols, left))} ${sign > 0 ? "+" : "-"} ${wrap(getIntegerText(symbols, right))}`,
    affine: undefined,
    variables: getVariables(symbols, [left, right]),
  });
};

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
  const symbolic = values.map((value) => getSymbolic(symbols, value));
  if (symbolic.every((entry) => entry === undefined)) return undefined;
  if (name === "~") return negate(symbols, values[0]);
  if ((name === "\\in" || name === "\\notin") && symbolic[0] === undefined) return undefined;
  if (!ARITHMETIC.has(name) || values.length !== 2) {
    throw new TlaTypeScriptError(`tla-ts can't apply ${name} to a symbolic value`);
  }
  if (name === "+" || name === "-")
    return add(symbols, values[0], values[1], name === "+" ? 1 : -1);
  return compare(symbols, name, values[0], values[1]);
};

const getBoundText = (bound: Bound) =>
  `${bound.variable} ${bound.isLow ? ">=" : "<="} ${bound.value < 0 ? `(${bound.value})` : bound.value}`;

/** value with each symbol in variable from moved to variable target, where target is from + delta. */
export const shiftValue = (
  symbols: Symbols,
  value: Value,
  from: string,
  target: string,
  delta: number,
): Value => {
  if (typeof value !== "object") return value;
  if (value.kind === "ModelValue") {
    const symbolic = getSymbolic(symbols, value);
    if (symbolic === undefined || !symbolic.variables.includes(from)) return value;
    if (symbolic.kind === "Integer" && symbolic.affine !== undefined) {
      return createInteger(symbols, target, symbolic.affine.offset - delta);
    }
    if (symbolic.kind === "Boolean" && symbolic.bound !== undefined) {
      const bound = {
        variable: target,
        isLow: symbolic.bound.isLow,
        value: symbolic.bound.value + delta,
      };
      return createBoolean(symbols, getBoundText(bound), bound, [target]);
    }
    throw new TlaTypeScriptError(
      `tla-ts can't write ${symbolic.text} over ${target}, since it isn't affine in ${from}`,
    );
  }
  if (value.kind === "Set") {
    const elements = value.elements.map((element) =>
      shiftValue(symbols, element, from, target, delta),
    );
    return elements.every((element, index) => element === value.elements[index])
      ? value
      : createSet(elements);
  }
  if (value.kind !== "Function") return value;
  const domain = value.domain.map((key) => shiftValue(symbols, key, from, target, delta));
  const range = value.range.map((inner) => shiftValue(symbols, inner, from, target, delta));
  if (
    domain.every((key, index) => key === value.domain[index]) &&
    range.every((inner, index) => inner === value.range[index])
  ) {
    return value;
  }
  const isDomainKept = domain.every((key, index) => key === value.domain[index]);
  const shifted = setFunctionClass(
    isDomainKept
      ? createSortedFunction(domain, range)
      : createFunction(domain.map((key, index) => [key, range[index]])),
    value.functionClass,
  );
  shifted.shape = value.shape;
  return shifted;
};

/** value with each symbol in variable replaced by its value where variable is number. */
export const instantiateValue = (
  symbols: Symbols,
  value: Value,
  variable: string,
  number: number,
): Value => {
  if (typeof value !== "object") return value;
  if (value.kind === "ModelValue") {
    const symbolic = getSymbolic(symbols, value);
    if (symbolic === undefined || !symbolic.variables.includes(variable)) return value;
    if (symbolic.kind === "Integer" && symbolic.affine !== undefined) {
      return number + symbolic.affine.offset;
    }
    if (symbolic.kind === "Boolean" && symbolic.bound !== undefined) {
      return symbolic.bound.isLow ? number >= symbolic.bound.value : number <= symbolic.bound.value;
    }
    throw new TlaTypeScriptError(
      `tla-ts can't evaluate ${symbolic.text}, since it isn't affine in ${variable}`,
    );
  }
  if (value.kind === "Set") {
    const elements = value.elements.map((element) =>
      instantiateValue(symbols, element, variable, number),
    );
    return elements.every((element, index) => element === value.elements[index])
      ? value
      : createSet(elements);
  }
  if (value.kind !== "Function") return value;
  const domain = value.domain.map((key) => instantiateValue(symbols, key, variable, number));
  const range = value.range.map((inner) => instantiateValue(symbols, inner, variable, number));
  if (
    domain.every((key, index) => key === value.domain[index]) &&
    range.every((inner, index) => inner === value.range[index])
  ) {
    return value;
  }
  const isDomainKept = domain.every((key, index) => key === value.domain[index]);
  const instantiated = setFunctionClass(
    isDomainKept
      ? createSortedFunction(domain, range)
      : createFunction(domain.map((key, index) => [key, range[index]])),
    value.functionClass,
  );
  instantiated.shape = value.shape;
  return instantiated;
};

/** Whether two values are the same, reading symbols by what they mean rather than their text. */
export const isSameValue = (symbols: Symbols, left: Value, right: Value): boolean => {
  if (left === right) return true;
  const leftSymbolic = getSymbolic(symbols, left);
  const rightSymbolic = getSymbolic(symbols, right);
  if (leftSymbolic !== undefined || rightSymbolic !== undefined) {
    if (leftSymbolic === undefined || rightSymbolic === undefined) return false;
    if (leftSymbolic.kind === "Integer" && rightSymbolic.kind === "Integer") {
      return leftSymbolic.affine !== undefined && rightSymbolic.affine !== undefined
        ? leftSymbolic.affine.variable === rightSymbolic.affine.variable &&
            leftSymbolic.affine.offset === rightSymbolic.affine.offset
        : leftSymbolic.text === rightSymbolic.text;
    }
    if (leftSymbolic.kind === "Boolean" && rightSymbolic.kind === "Boolean") {
      return leftSymbolic.bound !== undefined && rightSymbolic.bound !== undefined
        ? leftSymbolic.bound.variable === rightSymbolic.bound.variable &&
            leftSymbolic.bound.isLow === rightSymbolic.bound.isLow &&
            leftSymbolic.bound.value === rightSymbolic.bound.value
        : leftSymbolic.text === rightSymbolic.text;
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
