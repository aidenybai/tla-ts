import { TlaTypeScriptError } from "../../errors";
import {
  applyFunction,
  createRecord,
  createTuple,
  formatValue,
  updateFunction,
  valuesEqual,
  type Value,
} from "../../values";
import {
  applySymbolic,
  createInteger,
  getSymbolic,
  instantiateValue,
  isSameValue,
  shiftValue,
  type Interval,
  type Symbols,
} from "./proof-symbols";
import { getRecordField } from "./proof-terms";
import { evaluateName, tracePaths, type Tracer } from "./proof-trace";

/** The states a spec reaches from its one initial state, as that state with its integers at positions set to one variable. */
export interface HeapFamily {
  base: Value;
  positions: Value[][];
  /** The range of the variable, from 0 where no state TLC reached holds a negative integer there. */
  range: Interval;
}

const STATE_LIMIT = 8;
const PATH_LIMIT = 40;

const isFunction = (value: Value): value is Extract<Value, { kind: "Function" }> =>
  typeof value === "object" && value.kind === "Function";

const getInteger = (value: Value) => {
  if (getRecordField(value, "type") !== "number") return undefined;
  const number = getRecordField(value, "value");
  if (number === undefined || getRecordField(number, "k") !== "int") return undefined;
  const integer = getRecordField(number, "i");
  return typeof integer === "number" ? integer : undefined;
};

const getAt = (value: Value, path: readonly Value[]) =>
  path.reduce((inner, key) => applyFunction(inner, key), value);

/** A JS.tla number whose integer is the symbol variable. */
export const createSymbolicNumber = (symbols: Symbols, variable: string) => {
  const integer = createInteger(symbols, variable);
  return createRecord([
    ["type", "number"],
    [
      "value",
      createRecord([
        ["k", "int"],
        ["neg", applySymbolic(symbols, "<", [integer, 0]) ?? false],
        ["i", integer],
        ["m", createTuple([])],
        ["e", 0],
      ]),
    ],
  ]);
};

const addPositions = (
  base: Value,
  state: Value,
  path: Value[],
  positions: Map<string, Value[]>,
): void => {
  if (base === state) return;
  if (isFunction(base) && isFunction(state)) {
    if (getInteger(base) !== undefined && getInteger(state) !== undefined) {
      positions.set(formatValue(createTuple(path)), path);
      return;
    }
    if (
      base.domain.length === state.domain.length &&
      base.domain.every((key, index) => valuesEqual(key, state.domain[index]))
    ) {
      for (const [index, key] of base.domain.entries()) {
        addPositions(base.range[index], state.range[index], [...path, key], positions);
      }
      return;
    }
  }
  if (valuesEqual(base, state)) return;
  throw new TlaTypeScriptError(
    `tla-ts can't prove a spec whose states differ in more than their integers, as at ${formatValue(createTuple(path))}`,
  );
};

/** Whether check, a condition on a tuple of the state, can be false of state, whose symbols are in the ranges intervals gives. */
export const canBeFalse = (
  tracer: Tracer,
  check: string,
  state: Value,
  intervals: ReadonlyMap<string, Interval>,
) => {
  try {
    return tracePaths(tracer, check, () => [createTuple([state])], intervals, PATH_LIMIT).some(
      (path) => path.result !== true,
    );
  } catch (error) {
    if (!(error instanceof TlaTypeScriptError)) throw error;
    return true;
  }
};

/** The family of the states where checks hold that operators, each a step on a tuple of the state, reach from the spec's initial state. */
export const findHeapFamily = (
  tracer: Tracer,
  operators: readonly string[],
  checks: readonly string[],
): HeapFamily => {
  const initial = evaluateName(tracer, "InitialSet");
  if (typeof initial !== "object" || initial.kind !== "Set" || initial.elements.length !== 1) {
    throw new TlaTypeScriptError("tla-ts can't prove a spec that starts in more than one state");
  }
  const base = initial.elements[0];
  const states = [base];
  const rejected: Value[] = [];
  for (let index = 0; index < states.length && states.length < STATE_LIMIT; index++) {
    for (const operator of operators) {
      const paths = tracePaths(
        tracer,
        operator,
        () => [createTuple([states[index]])],
        new Map(),
        1,
      );
      const successors = paths[0]?.result;
      if (typeof successors !== "object" || successors.kind !== "Set") continue;
      for (const successor of successors.elements) {
        if ([...states, ...rejected].some((state) => valuesEqual(state, successor))) continue;
        const isRejected = checks.some((check) => canBeFalse(tracer, check, successor, new Map()));
        (isRejected ? rejected : states).push(successor);
      }
    }
  }
  const found = new Map<string, Value[]>();
  for (const state of states) addPositions(base, state, [], found);
  if (found.size === 0) {
    for (const state of rejected) addPositions(base, state, [], found);
  }
  const positions = [...found.values()];
  const getColumn = (path: readonly Value[]) =>
    states.map((state) => getInteger(getAt(state, path)) ?? Number.NaN);
  const first = positions[0];
  if (first === undefined) {
    throw new TlaTypeScriptError(
      "tla-ts can't prove a spec whose steps change none of its integers",
    );
  }
  const column = getColumn(first);
  if (positions.some((path) => !getColumn(path).every((value, index) => value === column[index]))) {
    throw new TlaTypeScriptError(
      "tla-ts can't prove a spec whose states hold two integers that differ",
    );
  }
  const limit = evaluateName(tracer, "IntLimit");
  if (typeof limit !== "number") throw new TlaTypeScriptError("tla-ts can't read IntLimit");
  return {
    base,
    positions,
    range: { low: column.every((value) => value >= 0) ? 0 : 1 - limit, high: limit - 1 },
  };
};

/** The integer that family's variable has in state. */
export const getFamilyInteger = (family: HeapFamily, state: Value) =>
  getRecordField(getRecordField(getAt(state, family.positions[0] ?? []), "value") ?? false, "i");

/** The argument at which start, the state of family over variable, is state, where one is. */
export const getInstanceArgument = (
  symbols: Symbols,
  family: HeapFamily,
  start: Value,
  variable: string,
  state: Value,
) => {
  const integer = getFamilyInteger(family, state);
  if (typeof integer === "number") {
    return isSameValue(symbols, state, instantiateValue(symbols, start, variable, integer))
      ? String(integer)
      : undefined;
  }
  const symbolic = integer === undefined ? undefined : getSymbolic(symbols, integer);
  const affine = symbolic?.kind === "Integer" ? symbolic.affine : undefined;
  if (symbolic === undefined || affine?.variable !== variable) return undefined;
  const shifted = shiftValue(symbols, start, variable, variable, -affine.offset);
  return isSameValue(symbols, state, shifted) ? symbolic.text : undefined;
};

/** The state of family whose integers are the symbol variable. */
export const getFamilyState = (symbols: Symbols, family: HeapFamily, variable: string) => {
  const number = createSymbolicNumber(symbols, variable);
  return family.positions.reduce(
    (state, path) => updateFunction(state, path, 0, () => number),
    family.base,
  );
};
