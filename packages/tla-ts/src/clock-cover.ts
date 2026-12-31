import { getField, isFunction } from "./endless-counter";
import { getStateHash, isSameState } from "./fingerprints";
import { createTuple, type FunctionValue, isSameValue, updateFunction, type Value } from "./values";

export interface ClockCover {
  hasStates: () => boolean;
  isCovered: (state: Value[]) => boolean;
  add: (state: Value[], position: number) => number;
}

export const BOUNDS_PATH: Value[] = ["time", "bounds"];
const NO_BOUNDS = createTuple([]);

export const getBounds = (state: Value[]) => {
  const time = getField(state[0], "time");
  const nodes = getField(time, "nodes");
  if (!isFunction(nodes) || nodes.range.length === 0) return undefined;
  const bounds = getField(time, "bounds");
  return isFunction(bounds) ? bounds : undefined;
};

export const hasStoredTime = (state: Value[]) => getBounds(state) !== undefined;

export const hasNewTime = (state: Value[], parent: Value[]) => {
  if (!hasStoredTime(state)) return false;
  const time = getField(state[0], "time");
  const parentTime = getField(parent[0], "time");
  return time === undefined || parentTime === undefined || !isSameValue(time, parentTime);
};

const withoutBounds = (state: Value[]) =>
  state.with(
    0,
    updateFunction(state[0], BOUNDS_PATH, 0, () => NO_BOUNDS),
  );

export const hideClockBounds = (state: Value[]) =>
  hasStoredTime(state) ? withoutBounds(state) : state;

export const getLimbs = (integer: Value | undefined): Value[] => {
  const magnitude = getField(integer, "mag");
  return isFunction(magnitude) ? magnitude.range : [];
};

const compareIntegers = (left: Value | undefined, right: Value | undefined) => {
  const isNegative = getField(left, "neg") === true;
  if (isNegative !== (getField(right, "neg") === true)) return isNegative ? -1 : 1;
  const leftLimbs = getLimbs(left);
  const rightLimbs = getLimbs(right);
  let order = leftLimbs.length - rightLimbs.length;
  for (let index = leftLimbs.length - 1; order === 0 && index >= 0; index--) {
    order = Number(leftLimbs[index]) - Number(rightLimbs[index]);
  }
  return isNegative ? -order : order;
};

const isWithin = (bound: Value, limit: Value) => {
  if (getField(limit, "inf") === true) return true;
  if (getField(bound, "inf") === true) return false;
  const order = compareIntegers(getField(bound, "c"), getField(limit, "c"));
  return (
    order < 0 ||
    (order === 0 && (getField(limit, "ns") === true || getField(bound, "ns") === false))
  );
};

export const areWithin = (bounds: FunctionValue, limits: FunctionValue) => {
  for (let row = 0; row < bounds.range.length; row++) {
    const rowBounds = bounds.range[row];
    const rowLimits = limits.range[row];
    if (!isFunction(rowBounds) || !isFunction(rowLimits)) return false;
    for (let column = 0; column < rowBounds.range.length; column++) {
      if (!isWithin(rowBounds.range[column], rowLimits.range[column])) return false;
    }
  }
  return true;
};

const isCoveredBy = (state: Value[], stored: Value[]) => {
  const bounds = getBounds(state);
  const limits = getBounds(stored);
  return (
    bounds !== undefined &&
    limits !== undefined &&
    areWithin(bounds, limits) &&
    isSameState(withoutBounds(stored), withoutBounds(state))
  );
};

export const createClockCover = (states: Value[][]): ClockCover => {
  const positions = new Map<number, number[]>();
  return {
    hasStates: () => positions.size > 0,
    isCovered: (state) => {
      if (getBounds(state) === undefined) return false;
      const candidates = positions.get(getStateHash(withoutBounds(state)));
      if (candidates === undefined) return false;
      for (let index = 0; index < candidates.length; index++) {
        if (isCoveredBy(state, states[candidates[index]])) return true;
      }
      return false;
    },
    add: (state, position) => {
      if (getBounds(state) === undefined) return 0;
      const hash = getStateHash(withoutBounds(state));
      const candidates = positions.get(hash);
      if (candidates === undefined) {
        positions.set(hash, [position]);
        return 0;
      }
      let count = 0;
      for (let index = 0; index < candidates.length; index++) {
        const candidate = candidates[index];
        if (!isCoveredBy(states[candidate], state)) candidates[count++] = candidate;
      }
      const coveredCount = candidates.length - count;
      candidates.length = count;
      candidates.push(position);
      return coveredCount;
    },
  };
};
