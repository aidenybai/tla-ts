import type { ArithmeticOperator, Rounding } from "./arithmetic";
import type { Limits } from "./values";

export const divide = (dividend: bigint, divisor: bigint, rounding: Rounding) => {
  const quotient = dividend / divisor;
  const isExact = dividend % divisor === 0n;
  if (isExact || rounding === "trunc") return quotient;
  if (rounding === "floor") return dividend < 0n ? quotient - 1n : quotient;
  return dividend < 0n ? quotient : quotient + 1n;
};

export const getCommonDivisor = (left: bigint, right: bigint): bigint =>
  right === 0n ? (left < 0n ? -left : left) : getCommonDivisor(right, left % right);

/** The largest power of ten that divides a positive integer. */
export const getPowerOfTen = (integer: bigint) =>
  10n ** BigInt(/0*$/.exec(String(integer))?.[0].length ?? 0);

const combine = (
  left: bigint | undefined,
  right: bigint | undefined,
  run: (first: bigint, second: bigint) => bigint,
) => (left === undefined || right === undefined ? undefined : run(left, right));

export const getHigher = (left: bigint | undefined, right: bigint | undefined) =>
  left === undefined || (right !== undefined && right > left) ? right : left;

export const getLower = (left: bigint | undefined, right: bigint | undefined) =>
  left === undefined || (right !== undefined && right < left) ? right : left;

const add = (left: bigint, right: bigint) => left + right;

const subtract = (left: bigint, right: bigint) => left - right;

const multiplyLimits = (left: Limits, right: Limits): Limits => {
  const ends = [left.low, left.high].flatMap((first) =>
    [right.low, right.high].map((second) =>
      combine(first, second, (inner, other) => inner * other),
    ),
  );
  const known = ends.filter((end) => end !== undefined);
  if (known.length === ends.length) {
    return known.reduce<Limits>(
      (limits, end) => ({
        low: getLower(limits.low, end),
        high: getHigher(limits.high, end),
      }),
      {},
    );
  }
  const isPositive = [left, right].every((side) => side.low !== undefined && side.low >= 0n);
  return isPositive ? { low: ends[0] } : {};
};

const getRemainderLimits = (dividend: Limits, divisor: bigint): Limits => {
  const isPositive = dividend.low !== undefined && dividend.low >= 0n;
  const isNegative = dividend.high !== undefined && dividend.high <= 0n;
  return { low: isPositive ? 0n : 1n - divisor, high: isNegative ? 0n : divisor - 1n };
};

/** The limits of what an operator gives two integers with limits. */
export const getResultLimits = (
  operator: Exclude<ArithmeticOperator, "/">,
  left: Limits,
  right: Limits,
): Limits => {
  if (operator === "*") return multiplyLimits(left, right);
  if (operator === "%") return getRemainderLimits(left, right.high ?? 0n);
  return operator === "+"
    ? { low: combine(left.low, right.low, add), high: combine(left.high, right.high, add) }
    : {
        low: combine(left.low, right.high, subtract),
        high: combine(left.high, right.low, subtract),
      };
};

/** The limits of a division by a positive integer, rounded. */
export const getQuotientLimits = (
  dividend: Limits,
  divisor: bigint,
  rounding: Rounding,
): Limits => ({
  low: dividend.low === undefined ? undefined : divide(dividend.low, divisor, rounding),
  high: dividend.high === undefined ? undefined : divide(dividend.high, divisor, rounding),
});

export const isWithin = (limits: Limits, low: bigint, high: bigint) =>
  limits.low !== undefined && limits.high !== undefined && limits.low >= low && limits.high <= high;
