import type { createBoundedArithmetic } from "./bounded-arithmetic";
import type { Heap } from "./heap";
import { addSums, getConstantSum, getWholes, scaleSum, type IntegerSum } from "./integer-sums";
import { getResultLimits } from "./limits";
import { Quotient, Symbolic, type JsValue } from "./values";

interface Span {
  low: number;
  high: number;
}

const DAY = 86_400_000;
const MOST_TIME = 8.64e15;
const MOST_CHOICES = 2_000;
const CYCLE_MONTHS = 4_800;
const CYCLE_DAYS = 146_097;
// V8 makes no date from a year or a month beyond these.
const MOST_YEAR = 1_000_000;
const MOST_MONTH = 10_000_000;
const DATE_FIELDS = ["FullYear", "Month", "Date"];
const TIME_FIELDS = ["Hours", "Minutes", "Seconds", "Milliseconds"];
const SIZES = [DAY, 3_600_000, 60_000, 1_000, 1];
const METHOD =
  /^(get|set)(UTC)?(FullYear|Month|Date|Day|Hours|Minutes|Seconds|Milliseconds|Time|TimezoneOffset)$/;

const getFirstDay = (month: number) => {
  const cycle = Math.floor(month / CYCLE_MONTHS);
  const day = new Date(0).setUTCFullYear(0, month - cycle * CYCLE_MONTHS, 1) / DAY;
  return day + cycle * CYCLE_DAYS;
};

const getMonthOf = (time: number) => {
  const date = new Date(time);
  return date.getUTCFullYear() * 12 + date.getUTCMonth();
};

const LOCAL = new Intl.DateTimeFormat();

const isLocalUtc = () => /^(?:Etc\/)?(?:UTC|GMT)$/.test(LOCAL.resolvedOptions().timeZone);

/** What Date computes from a time that depends on the state, or undefined where it needs the values of the state. */
export const createDateTimes = (
  heap: Heap,
  arithmetic: ReturnType<typeof createBoundedArithmetic>,
) => {
  const sums = arithmetic.sums;

  const isAtLeast = (value: JsValue, least: number) => {
    if (typeof value === "number") return value >= least;
    const limits = arithmetic.getLimits(value);
    if (limits.low !== undefined && limits.low >= BigInt(least)) return true;
    if (limits.high !== undefined && limits.high < BigInt(least)) return false;
    return heap.test(sums.isSumAtLeast(sums.readSum(value), BigInt(least)));
  };

  const getSpan = (value: JsValue): Span | undefined => {
    const limits = arithmetic.getLimits(value);
    return limits.low === undefined || limits.high === undefined
      ? undefined
      : { low: Number(limits.low), high: Number(limits.high) };
  };

  const search = (value: JsValue, span: Span, getLeast: (index: number) => number) => {
    if (span.high - span.low > MOST_CHOICES) return undefined;
    let low = span.low;
    let high = span.high;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (isAtLeast(value, getLeast(middle))) low = middle;
      else high = middle - 1;
    }
    return low;
  };

  const chooseInteger = (value: JsValue) => {
    const span = getSpan(value);
    return span && search(value, span, (integer) => integer);
  };

  const limitTime = (time: JsValue, low: number, high: number) =>
    arithmetic.limit(time, { low: BigInt(low), high: BigInt(high) });

  const chooseMonth = (time: JsValue) => {
    const span = getSpan(time);
    const month =
      span &&
      search(
        time,
        { low: getMonthOf(span.low), high: getMonthOf(span.high) },
        (middle) => getFirstDay(middle) * DAY,
      );
    if (month !== undefined) {
      limitTime(time, getFirstDay(month) * DAY, getFirstDay(month + 1) * DAY - 1);
    }
    return month;
  };

  const divide = (sum: IntegerSum, divisor: number) => sums.divideSum(sum, BigInt(divisor));

  const getRemainder = (sum: IntegerSum, divisor: number) => {
    const rest = addSums(sum, getWholes(sum, BigInt(divisor)), -BigInt(divisor));
    const dividend = sums.writeSum(rest);
    const low = arithmetic.getLimits(dividend).low;
    return low !== undefined && low >= 0n
      ? arithmetic.calculate("%", dividend, divisor)
      : arithmetic.limit(sums.writeSum(addSums(rest, divide(rest, divisor), -BigInt(divisor))), {
          low: 0n,
          high: BigInt(divisor) - 1n,
        });
  };

  const clip = (time: JsValue): JsValue => {
    if (typeof time === "number") return new Date(time).getTime();
    const whole = arithmetic.calculate("+", sums.writeSum(sums.readSum(time)), 0);
    return isAtLeast(whole, -MOST_TIME) && !isAtLeast(whole, MOST_TIME + 1)
      ? limitTime(whole, -MOST_TIME, MOST_TIME)
      : NaN;
  };

  const chooseExtremum = (value: Symbolic): IntegerSum => {
    const extremum = value.value.extremum;
    if (extremum === undefined) return sums.readSum(value);
    const left = sums.readSum(new Symbolic("number", extremum.left));
    const right = sums.readSum(new Symbolic("number", extremum.right));
    const isLeftMost = heap.test(sums.isSumAtLeast(addSums(left, right, -1n), 0n));
    return isLeftMost === (extremum.name === "max") ? left : right;
  };

  const chooseExtrema = (value: JsValue): JsValue => {
    const sum = sums.readSum(value);
    const terms = [...sum.terms.values()];
    if (terms.every((term) => term.value.extremum === undefined)) return value;
    return sums.writeSum(
      terms.reduce(
        (chosen, term) =>
          addSums(chosen, chooseExtremum(new Symbolic("number", term.value)), term.factor),
        getConstantSum(sum.offset),
      ),
    );
  };

  const toInteger = (value: JsValue): JsValue => {
    if (value instanceof Quotient) return arithmetic.round("trunc", value);
    if (typeof value !== "number") return chooseExtrema(value);
    return Number.isFinite(value) ? Math.trunc(value) + 0 : NaN;
  };

  const getField = (time: JsValue, field: string): JsValue | undefined => {
    const sum = sums.readSum(time);
    const unit = TIME_FIELDS.indexOf(field);
    if (unit >= 0) {
      const size = SIZES[unit + 1];
      return getRemainder(divide(sum, size), SIZES[unit] / size);
    }
    const day = divide(sum, DAY);
    if (field === "Day") return getRemainder(addSums(day, getConstantSum(4n)), 7);
    const month = chooseMonth(time);
    if (month === undefined) return undefined;
    if (field === "FullYear") return Math.floor(month / 12);
    if (field === "Month") return month - Math.floor(month / 12) * 12;
    const first = getFirstDay(month);
    return arithmetic.limit(sums.writeSum(addSums(day, getConstantSum(BigInt(1 - first)))), {
      low: 1n,
      high: BigInt(getFirstDay(month + 1) - first),
    });
  };

  const joinDate = (
    year: JsValue | undefined,
    month: JsValue | undefined,
    date: JsValue | undefined,
  ) => {
    const knownYear = year === undefined ? undefined : chooseInteger(year);
    const knownMonth = month === undefined ? undefined : chooseInteger(month);
    if (knownYear === undefined || knownMonth === undefined || date === undefined) return undefined;
    return Math.abs(knownYear) > MOST_YEAR || Math.abs(knownMonth) > MOST_MONTH
      ? NaN
      : addSums(
          sums.readSum(date),
          getConstantSum(BigInt(getFirstDay(knownYear * 12 + knownMonth) - 1)),
        );
  };

  const join = (day: IntegerSum | number | undefined, rest: IntegerSum) => {
    if (day === undefined || typeof day === "number") return day;
    const size = { low: BigInt(DAY), high: BigInt(DAY) };
    const days = getResultLimits("*", arithmetic.getLimits(sums.writeSum(day)), size);
    const limits = getResultLimits("+", days, arithmetic.getLimits(sums.writeSum(rest)));
    return clip(arithmetic.limit(sums.writeSum(addSums(rest, day, size.low)), limits));
  };

  const joinTime = (inputs: readonly JsValue[], first: number) =>
    inputs.reduce<IntegerSum>(
      (sum, input, index) => addSums(sum, sums.readSum(input), BigInt(SIZES[first + index + 1])),
      getConstantSum(0n),
    );

  const setTimeFields = (time: JsValue, first: number, inputs: readonly JsValue[]) => {
    const sum = sums.readSum(time);
    const higher = scaleSum(divide(sum, SIZES[first]), BigInt(SIZES[first]));
    const lower = sums.readSum(getRemainder(sum, SIZES[first + inputs.length]));
    return clip(sums.writeSum(addSums(addSums(higher, joinTime(inputs, first)), lower)));
  };

  const setDateFields = (time: JsValue, first: number, inputs: readonly JsValue[]) => {
    const fields = DATE_FIELDS.map((field, index) =>
      index >= first && index - first < inputs.length
        ? inputs[index - first]
        : getField(time, field),
    );
    return join(
      joinDate(fields[0], fields[1], fields[2]),
      sums.readSum(getRemainder(sums.readSum(time), DAY)),
    );
  };

  const createTime = (inputs: readonly JsValue[]) => {
    const values = inputs.map(toInteger);
    if (values.some(Number.isNaN)) return NaN;
    const year = chooseInteger(values[0]);
    if (year === undefined) return undefined;
    const day = joinDate(
      year >= 0 && year < 100 ? 1900 + year : year,
      values[1] ?? 0,
      values[2] ?? 1,
    );
    return join(day, joinTime(values.slice(3), 0));
  };

  const setTime = (time: JsValue, field: string, inputs: readonly JsValue[]) => {
    const values = inputs.map(toInteger);
    if (values.length === 0 || values.some(Number.isNaN)) return NaN;
    if (field === "Time") return clip(values[0]);
    const unit = TIME_FIELDS.indexOf(field);
    const known = Number.isNaN(time) && field === "FullYear" ? 0 : time;
    if (Number.isNaN(known)) return NaN;
    return unit >= 0
      ? setTimeFields(known, unit, values)
      : setDateFields(known, DATE_FIELDS.indexOf(field), values);
  };

  const callMethod = (name: string, time: JsValue, inputs: readonly JsValue[]) => {
    if (name === "valueOf" || name === "getTime") return { result: time, time };
    const parsed = METHOD.exec(name);
    if (parsed === null || (parsed[2] === undefined && parsed[3] !== "Time" && !isLocalUtc())) {
      return undefined;
    }
    if (parsed[1] === "set") {
      const changed = setTime(time, parsed[3], inputs);
      return changed === undefined ? undefined : { result: changed, time: changed };
    }
    if (parsed[3] === "TimezoneOffset") return { result: 0, time };
    const result = getField(time, parsed[3]);
    return result === undefined ? undefined : { result, time };
  };

  return { callMethod, clip, createTime, isLocalUtc, toInteger };
};
