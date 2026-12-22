import { TlaTypeScriptError } from "../../errors";
import { createModelValue, valuesEqual, type Value } from "../../values";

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
}

/** A symbolic boolean, a bound on one variable where that is known. */
export interface SymbolicBoolean {
  kind: "Boolean";
  text: string;
  bound: Bound | undefined;
}

export type Symbolic = SymbolicInteger | SymbolicBoolean;

interface Interval {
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
});

/** Starts an evaluation of one path: the decisions to take and the ranges its variables start in. */
export const startPath = (
  symbols: Symbols,
  path: readonly boolean[],
  intervals: ReadonlyMap<string, Interval>,
) => {
  symbols.path = path;
  symbols.taken = [];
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
  return addSymbol(symbols, { kind: "Integer", text: getAffineText(affine), affine });
};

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

const createBoolean = (symbols: Symbols, text: string, bound: Bound | undefined): Value => {
  if (bound !== undefined) {
    const decided = getBoundTruth(symbols, bound);
    if (decided !== undefined) return decided;
  }
  return addSymbol(symbols, { kind: "Boolean", text, bound });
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

const compare = (symbols: Symbols, operator: string, left: Value, right: Value): Value => {
  const leftAffine = getAffine(symbols, left);
  const rightAffine = getAffine(symbols, right);
  const text = `${wrap(getIntegerText(symbols, left))} ${operator} ${wrap(getIntegerText(symbols, right))}`;
  const isStrict = operator === "<" || operator === ">";
  const isLeftSmaller = operator === "<" || operator === "<=";
  if (typeof leftAffine === "object" && typeof rightAffine === "number") {
    const limit = rightAffine - leftAffine.offset;
    return createBoolean(symbols, text, {
      variable: leftAffine.variable,
      isLow: !isLeftSmaller,
      value: isStrict ? (isLeftSmaller ? limit - 1 : limit + 1) : limit,
    });
  }
  if (typeof leftAffine === "number" && typeof rightAffine === "object") {
    const limit = leftAffine - rightAffine.offset;
    return createBoolean(symbols, text, {
      variable: rightAffine.variable,
      isLow: isLeftSmaller,
      value: isStrict ? (isLeftSmaller ? limit + 1 : limit - 1) : limit,
    });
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
  return createBoolean(symbols, text, undefined);
};

const add = (symbols: Symbols, left: Value, right: Value, sign: number): Value => {
  const leftAffine = getAffine(symbols, left);
  const rightAffine = getAffine(symbols, right);
  if (typeof leftAffine === "object" && typeof rightAffine === "number") {
    const affine = {
      variable: leftAffine.variable,
      offset: leftAffine.offset + sign * rightAffine,
    };
    return addSymbol(symbols, { kind: "Integer", text: getAffineText(affine), affine });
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
