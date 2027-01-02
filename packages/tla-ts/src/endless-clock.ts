import { areWithin, BOUNDS_PATH, getBounds, getLimbs, hideClockBounds } from "./clock-cover";
import { type Counter, findCounter, getField, isFunction, isSameNumber } from "./endless-counter";
import { isVirtualMachineError, TlaError } from "./errors";
import { joinLimbs, splitLimbs } from "./step-engine/limbs";
import type { Successor } from "./successors";
import {
  createRecord,
  createTuple,
  type FunctionValue,
  updateFunction,
  type Value,
} from "./values";

export type Limits = (bigint | undefined)[][];

export const UNITS_PER_MS = 512n;
const DELAY_SHIFT = 23n;
const LATE_TIMES = new Map<Value | undefined, bigint>([
  ["date", 2n ** 51n * UNITS_PER_MS],
  ["perf", 2n ** 43n * UNITS_PER_MS],
]);

const readLimit = (bound: Value) => {
  if (getField(bound, "inf") === true) return undefined;
  const integer = getField(bound, "c");
  const magnitude = joinLimbs(getLimbs(integer)) * 2n;
  const isInclusive = getField(bound, "ns") === true;
  return (getField(integer, "neg") === true ? -magnitude : magnitude) + (isInclusive ? 1n : 0n);
};

const createLimit = (limit: bigint | undefined) => {
  if (limit === undefined) return createRecord([["inf", true]]);
  const units = limit >> 1n;
  const isNegative = units < 0n;
  const integer = createRecord([
    ["mag", createTuple(splitLimbs(isNegative ? -units : units))],
    ["neg", isNegative],
  ]);
  return createRecord([
    ["c", integer],
    ["ns", (limit & 1n) === 1n],
  ]);
};

export const readLimits = (bounds: FunctionValue): Limits =>
  bounds.range.map((row) => (isFunction(row) ? row.range.map(readLimit) : []));

export const setLimits = (state: Value[], limits: Limits) =>
  state.with(
    0,
    limits.reduce(
      (moved, row, rowIndex) =>
        row.reduce(
          (movedRow, limit, column) =>
            updateFunction(movedRow, [...BOUNDS_PATH, rowIndex, column], 0, () =>
              createLimit(limit),
            ),
          moved,
        ),
      state[0],
    ),
  );

const addLimits = (left: bigint, right: bigint) =>
  (((left >> 1n) + (right >> 1n)) << 1n) | (left & right & 1n);

export const closeLimits = (limits: Limits) => {
  for (let middle = 0; middle < limits.length; middle++) {
    for (const row of limits) {
      for (let column = 0; column < row.length; column++) {
        const first = row[middle];
        const second = limits[middle][column];
        if (first === undefined || second === undefined) continue;
        const sum = addLimits(first, second);
        const limit = row[column];
        if (limit === undefined || sum < limit) row[column] = sum;
      }
    }
  }
  return limits.every((row, index) => row[index] === 1n);
};

const getLateState = (state: Value[], delay: number): Value[] | undefined => {
  const nodes = getField(getField(state[0], "time"), "nodes");
  const bounds = getBounds(state);
  if (!isFunction(nodes) || bounds === undefined) return undefined;
  const limits = readLimits(bounds);
  for (let node = 0; node < nodes.range.length; node++) {
    const time = LATE_TIMES.get(getField(nodes.range[node], "clock"));
    if (time === undefined || getField(nodes.range[node], "kind") !== "read") return undefined;
    const earliest = time + BigInt(delay) * (time >> DELAY_SHIFT);
    const limit = -earliest * 2n + 1n;
    const current = limits[0][node + 1];
    if (current === undefined || limit < current) limits[0][node + 1] = limit;
  }
  return closeLimits(limits) ? setLimits(state, limits) : undefined;
};

export const isEndlessAnytime = (
  counter: Counter,
  state: Value[],
  expand: (start: Value[], visit: (successor: Successor) => boolean) => void,
): boolean => {
  const start = getLateState(state, 0);
  const later = getLateState(state, 1);
  if (start === undefined || later === undefined) return false;
  const laterBounds = getBounds(later);
  let isRepeated = false;
  try {
    expand(start, (successor) => {
      const repeated = findCounter(hideClockBounds(start), hideClockBounds(successor.state));
      const bounds = getBounds(successor.state);
      isRepeated =
        repeated !== undefined &&
        isSameNumber(repeated, counter) &&
        repeated.step === counter.step &&
        laterBounds !== undefined &&
        bounds !== undefined &&
        areWithin(laterBounds, bounds);
      return isRepeated;
    });
  } catch (error) {
    if (error instanceof TlaError || isVirtualMachineError(error)) return false;
    throw error;
  }
  return isRepeated;
};
