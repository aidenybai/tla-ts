import { MOST_CLOCK_FORKS } from "../typescript/spec/clock";
import {
  createRecord,
  createSet,
  createSortedFunction,
  createTuple,
  findKeyPosition,
  updateFunction,
  type FunctionValue,
  type Value,
} from "../values";
import {
  createField,
  FIELDS,
  getField,
  getFieldOf,
  getFunction,
  getList,
  getNumber,
  getString,
  lookup,
} from "./heap";
import type { NativeHeap } from "./native-heap";
import { isEmptyModel, rawBigIntFromTla, rawBigIntToTla, type NativeValue } from "./native-values";

export const FIELD_BOUNDS = createField("bounds");
export const FIELD_CLOCK = createField("clock");
const FIELD_INF = createField("inf");
const FIELD_NS = createField("ns");
const FIELD_SCHEDULER = createField("scheduler");
const UNITS_IN_MILLISECOND = 512;
const MOST_CLOCK_UNITS = 2 ** 62;
export const CLOCK_RANGE_C = (86400000n * 100000000n) << 9n;
export const CLOCK_TOP_C = (1n << 73n) / 1000000n + 1n;

export interface ClockBoundNative {
  readonly isInf: boolean;
  readonly c: bigint;
  readonly ns: boolean;
  tla: Value | undefined;
}

const CLOCK_INF_NATIVE: ClockBoundNative = {
  isInf: true,
  c: 0n,
  ns: false,
  tla: undefined,
};

export const CLOCK_ZERO_NATIVE: ClockBoundNative = {
  isInf: false,
  c: 0n,
  ns: true,
  tla: undefined,
};

export const clockBoundFromTla = (value: Value): ClockBoundNative => {
  if (getField(value, FIELD_INF) !== undefined) {
    return { isInf: true, c: 0n, ns: false, tla: value };
  }
  return {
    isInf: false,
    c: rawBigIntFromTla(getFieldOf(value, FIELDS.c)),
    ns: getField(value, FIELD_NS) === true,
    tla: value,
  };
};

export const clockBoundToTla = (bound: ClockBoundNative): Value => {
  if (bound.tla !== undefined) return bound.tla;
  const tla = bound.isInf
    ? createRecord([["inf", true]])
    : createRecord([
        ["c", rawBigIntToTla(bound.c)],
        ["ns", bound.ns],
      ]);
  bound.tla = tla;
  return tla;
};

export const clockSumNative = (
  left: ClockBoundNative,
  right: ClockBoundNative,
): ClockBoundNative =>
  left.isInf || right.isInf
    ? CLOCK_INF_NATIVE
    : { isInf: false, c: left.c + right.c, ns: left.ns && right.ns, tla: undefined };

const clockTighterNative = (left: ClockBoundNative, right: ClockBoundNative): boolean => {
  if (left.isInf) return false;
  if (right.isInf) return true;
  if (left.c !== right.c) return left.c < right.c;
  return !left.ns && right.ns;
};

export const clockMinNative = (
  left: ClockBoundNative,
  right: ClockBoundNative,
): ClockBoundNative => (clockTighterNative(right, left) ? right : left);

interface ClockTerm {
  plus: number;
  minus: number;
  units: bigint;
  clock: string | undefined;
}

export const isClockTime = (value: NativeValue): value is Value =>
  typeof value === "object" &&
  value !== null &&
  "kind" in value &&
  getField(value, FIELDS.host) === "clock";

const getClockTerm = (value: NativeValue): ClockTerm | undefined => {
  if (typeof value === "number") {
    const units = value * UNITS_IN_MILLISECOND;
    return Number.isInteger(units) && Math.abs(units) <= MOST_CLOCK_UNITS
      ? { plus: 0, minus: 0, units: BigInt(units), clock: undefined }
      : undefined;
  }
  if (!isClockTime(value) || getField(value, FIELD_SCHEDULER) !== undefined) return undefined;
  return {
    plus: getNumber(getFieldOf(value, FIELDS.p)),
    minus: getNumber(getFieldOf(value, FIELDS.n)),
    units: rawBigIntFromTla(getFieldOf(value, FIELDS.c)),
    clock: getString(getFieldOf(value, FIELD_CLOCK)),
  };
};

const negateClockTerm = (term: ClockTerm): ClockTerm => ({
  plus: term.minus,
  minus: term.plus,
  units: -term.units,
  clock: term.clock,
});

const addClockTerms = (left: ClockTerm, right: ClockTerm): ClockTerm | undefined => {
  if (left.clock !== undefined && right.clock !== undefined && left.clock !== right.clock) {
    return undefined;
  }
  const isLeftCanceled = left.plus === right.minus;
  const isRightCanceled = right.plus === left.minus;
  const leftPlus = isLeftCanceled ? 0 : left.plus;
  const rightPlus = isRightCanceled ? 0 : right.plus;
  const leftMinus = isRightCanceled ? 0 : left.minus;
  const rightMinus = isLeftCanceled ? 0 : right.minus;
  if ((leftPlus !== 0 && rightPlus !== 0) || (leftMinus !== 0 && rightMinus !== 0)) {
    return undefined;
  }
  return {
    plus: leftPlus === 0 ? rightPlus : leftPlus,
    minus: leftMinus === 0 ? rightMinus : leftMinus,
    units: left.units + right.units,
    clock: left.clock ?? right.clock,
  };
};

const createClockLimit = (
  units: bigint,
  isIncluded: boolean,
  isWhole: boolean,
): ClockBoundNative => ({
  isInf: false,
  c: isWhole ? ((isIncluded ? units : units - 1n) >> 9n) << 9n : units,
  ns: isIncluded || isWhole,
  tla: undefined,
});

const isClockLimitMet = (
  rows: ClockBoundNative[][],
  fromIndex: number,
  toIndex: number,
  limit: ClockBoundNative,
) => !clockTighterNative(clockSumNative(rows[toIndex][fromIndex], limit), CLOCK_ZERO_NATIVE);

const constrainClock = (
  rows: ClockBoundNative[][],
  fromIndex: number,
  toIndex: number,
  limit: ClockBoundNative,
) => {
  const target = rows[toIndex];
  for (let row = 0; row < rows.length; row++) {
    const bounds = rows[row];
    const reached = clockSumNative(bounds[fromIndex], limit);
    for (let column = 0; column < bounds.length; column++) {
      bounds[column] = clockMinNative(bounds[column], clockSumNative(reached, target[column]));
    }
  }
};

const getClockRows = (bounds: FunctionValue) => {
  const count = bounds.domain.length;
  const rows: ClockBoundNative[][] = Array.from({ length: count });
  for (let row = 0; row < count; row++) {
    const values = getFunction(bounds.range[row]).range;
    const limits: ClockBoundNative[] = Array.from({ length: count });
    for (let column = 0; column < count; column++) {
      limits[column] = clockBoundFromTla(values[column]);
    }
    rows[row] = limits;
  }
  return rows;
};

const isReadNode = (nodes: Value, id: number) =>
  id === 0 || getField(lookup(nodes, id), FIELDS.kind) === "read";

export const isClockTimeLess = (
  heap: NativeHeap,
  left: NativeValue,
  right: NativeValue,
): boolean | undefined => {
  const leftTerm = getClockTerm(left);
  const rightTerm = getClockTerm(right);
  if (leftTerm === undefined || rightTerm === undefined) return undefined;
  const delta = addClockTerms(leftTerm, negateClockTerm(rightTerm));
  if (delta?.clock === undefined) return undefined;
  const time = heap.getField(FIELDS.time);
  const nodes = getFieldOf(time, FIELDS.nodes);
  if (!isReadNode(nodes, delta.plus) || !isReadNode(nodes, delta.minus)) return undefined;
  const bounds = getFunction(getFieldOf(time, FIELD_BOUNDS));
  const rows = getClockRows(bounds);
  const plus = findKeyPosition(bounds, delta.plus);
  const minus = findKeyPosition(bounds, delta.minus);
  const isWhole = plus !== minus && delta.clock === "date";
  const units = delta.units;
  const less = createClockLimit(-units, false, isWhole);
  const greater = createClockLimit(units, false, isWhole);
  const atMost = createClockLimit(-units, true, isWhole);
  const atLeast = createClockLimit(units, true, isWhole);
  const canBeLess = isClockLimitMet(rows, plus, minus, less);
  const canBeGreater = isClockLimitMet(rows, minus, plus, greater);
  const canBeEqual =
    atLeast.c === units &&
    isClockLimitMet(rows, plus, minus, atMost) &&
    isClockLimitMet(rows, minus, plus, atLeast);
  const canBeOther = canBeEqual || canBeGreater;
  if (canBeLess !== canBeOther) return canBeLess;
  const forcedValue = getFieldOf(time, FIELDS.forced);
  if (!canBeLess || isEmptyModel(forcedValue)) return undefined;
  const forced = getList(forcedValue);
  const taken = getList(getFieldOf(time, FIELDS.taken));
  if (forced[0] === 0 || taken.length >= Math.max(forced.length, MOST_CLOCK_FORKS)) {
    return undefined;
  }
  const choice = taken.length < forced.length ? getNumber(forced[taken.length]) : 1;
  const isLess = choice === 1;
  if (isLess) constrainClock(rows, plus, minus, less);
  else constrainClock(rows, minus, plus, canBeEqual ? atLeast : greater);
  const range: Value[] = Array.from({ length: rows.length });
  for (let row = 0; row < rows.length; row++) {
    range[row] = createSortedFunction(bounds.domain, rows[row].map(clockBoundToTla));
  }
  const constrained = updateFunction(time, ["bounds"], 0, () =>
    createSortedFunction(bounds.domain, range),
  );
  const run = isLess ? ["lt"] : canBeEqual ? (canBeGreater ? ["eq", "gt"] : ["eq"]) : ["gt"];
  heap.setField(
    "time",
    updateFunction(constrained, ["taken"], 0, () =>
      createTuple([
        ...taken,
        createRecord([
          ["choice", choice],
          ["count", 2],
          ["isBlind", false],
          [
            "fact",
            createRecord([
              ["u", delta.plus],
              ["v", delta.minus],
              ["c", rawBigIntToTla(units)],
              ["run", createSet(run)],
            ]),
          ],
        ]),
      ]),
    ),
  );
  return isLess;
};

export const addClockTimes = (
  left: NativeValue,
  operator: "+" | "-",
  right: NativeValue,
): NativeValue | undefined => {
  if (
    (operator === "-" && Object.is(left, -0)) ||
    (typeof left === "number" && !Number.isInteger(left)) ||
    (typeof right === "number" && !Number.isInteger(right))
  ) {
    return undefined;
  }
  const leftTerm = getClockTerm(left);
  const rightTerm = getClockTerm(right);
  if (leftTerm === undefined || rightTerm === undefined) return undefined;
  const sum = addClockTerms(leftTerm, operator === "-" ? negateClockTerm(rightTerm) : rightTerm);
  if (sum?.clock !== "date") return undefined;
  if (sum.plus === 0 && sum.minus === 0) return Number(sum.units >> 9n);
  if (sum.units > MOST_CLOCK_UNITS || sum.units < -MOST_CLOCK_UNITS) return undefined;
  return createRecord([
    ["type", "number"],
    ["host", "clock"],
    ["clock", "date"],
    ["p", sum.plus],
    ["n", sum.minus],
    ["c", rawBigIntToTla(sum.units)],
  ]);
};
