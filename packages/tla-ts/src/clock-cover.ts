import { getField, isFunction } from "./endless-counter";
import { getStateHash, isSameState } from "./fingerprints";
import { createTuple, type FunctionValue, updateFunction, type Value } from "./values";

export interface ClockCover {
  isCovered: (state: Value[]) => boolean;
  add: (state: Value[], position: number) => void;
}

const BOUNDS_PATH: Value[] = ["time", "bounds"];
const NO_BOUNDS = createTuple([]);

const getBounds = (state: Value[]) => {
  const time = getField(state[0], "time");
  const nodes = getField(time, "nodes");
  if (!isFunction(nodes) || nodes.range.length === 0) return undefined;
  const bounds = getField(time, "bounds");
  return isFunction(bounds) ? bounds : undefined;
};

const withoutBounds = (state: Value[]) =>
  state.with(
    0,
    updateFunction(state[0], BOUNDS_PATH, 0, () => NO_BOUNDS),
  );

const getLimbs = (integer: Value | undefined): Value[] => {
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

const areWithin = (bounds: FunctionValue, limits: FunctionValue) => {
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

export const createClockCover = (states: Value[][]): ClockCover => {
  const positions = new Map<number, number[]>();
  return {
    isCovered: (state) => {
      const bounds = getBounds(state);
      if (bounds === undefined) return false;
      const rest = withoutBounds(state);
      const candidates = positions.get(getStateHash(rest)) ?? [];
      return candidates.some((position) => {
        const stored = states[position];
        const limits = getBounds(stored);
        return (
          limits !== undefined &&
          isSameState(withoutBounds(stored), rest) &&
          areWithin(bounds, limits)
        );
      });
    },
    add: (state, position) => {
      if (getBounds(state) === undefined) return;
      const hash = getStateHash(withoutBounds(state));
      const found = positions.get(hash);
      if (found === undefined) positions.set(hash, [position]);
      else found.push(position);
    },
  };
};
