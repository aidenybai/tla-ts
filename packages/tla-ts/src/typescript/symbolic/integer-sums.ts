import { getPresent } from "../../get-present";
import { getNumber, type Value } from "../proof-values";
import { divideDown, getRelation, type ArithmeticOperator } from "./arithmetic";
import type { Heap } from "./heap";
import { divide, getCommonDivisor } from "./limits";
import { getIntegerTerm, Symbolic, type JsValue, type Limits } from "./values";

interface LimitedArithmetic {
  calculate: (operator: ArithmeticOperator, left: JsValue, right: JsValue) => JsValue;
  getLimits: (value: JsValue) => Limits;
  limit: (value: JsValue, limits: Limits) => JsValue;
}

interface Term {
  value: Value;
  factor: bigint;
}

/** Integers that the state gives, each with a factor, and a constant. */
export interface IntegerSum {
  terms: ReadonlyMap<string, Term>;
  offset: bigint;
}

export const getConstantSum = (offset: bigint): IntegerSum => ({ terms: new Map(), offset });

export const addSums = (left: IntegerSum, right: IntegerSum, factor = 1n): IntegerSum => {
  const terms = new Map(left.terms);
  for (const [text, term] of right.terms) {
    const sum = (terms.get(text)?.factor ?? 0n) + term.factor * factor;
    if (sum === 0n) terms.delete(text);
    else terms.set(text, { value: term.value, factor: sum });
  }
  return { terms, offset: left.offset + right.offset * factor };
};

export const scaleSum = (sum: IntegerSum, factor: bigint) =>
  addSums(getConstantSum(0n), sum, factor);

const getCommonFactor = (sum: IntegerSum) =>
  [...sum.terms.values()].reduce((known, term) => getCommonDivisor(term.factor, known), 0n);

const divideTerms = (sum: IntegerSum, divisor: bigint): IntegerSum => {
  const terms = new Map<string, Term>();
  for (const [text, term] of sum.terms) {
    terms.set(text, { value: term.value, factor: term.factor / divisor });
  }
  return { terms, offset: divide(sum.offset, divisor, "floor") };
};

const getOnlyTerm = (sum: IntegerSum) => {
  const only = sum.terms.size === 1 ? [...sum.terms.values()][0] : undefined;
  return only?.factor === 1n ? only.value : undefined;
};

const writeInteger = (integer: bigint): JsValue =>
  Number.isSafeInteger(Number(integer))
    ? Number(integer)
    : new Symbolic("number", getNumber(integer));

/** Reads integers as sums, divides them rounded down and compares them, without what their terms have in common. */
export const createIntegerSums = (heap: Heap, arithmetic: LimitedArithmetic) => {
  const readTerm = (value: Value): IntegerSum => {
    if (typeof value.constant === "bigint") return getConstantSum(value.constant);
    if (value.shift) {
      return addSums(readTerm(value.shift.integer), getConstantSum(value.shift.offset));
    }
    if (value.product) return scaleSum(readTerm(value.product.factor), value.product.multiplier);
    if (value.difference) {
      return addSums(readTerm(value.difference.left), readTerm(value.difference.right), -1n);
    }
    if (value.sum) return addSums(readTerm(value.sum.left), readTerm(value.sum.right));
    if (value.remainder?.isPositive) {
      const dividend = readTerm(value.remainder.dividend);
      const divisor = value.remainder.divisor;
      return addSums(dividend, divideSum(dividend, divisor), -divisor);
    }
    return { terms: new Map([[value.text, { value, factor: 1n }]]), offset: 0n };
  };

  const readSum = (value: JsValue) => readTerm(getPresent(getIntegerTerm(value)));

  const writeSum = (sum: IntegerSum): JsValue => {
    const terms = [...sum.terms.values()].sort((left, right) =>
      left.value.text < right.value.text ? -1 : 1,
    );
    const added = terms
      .filter((term) => term.factor > 0n)
      .map((term) => writeProduct(term.value, term.factor));
    const taken = terms
      .filter((term) => term.factor < 0n)
      .map((term) => writeProduct(term.value, -term.factor));
    const offset = writeInteger(sum.offset);
    const total = taken.reduce<JsValue>(
      (rest, term) => arithmetic.calculate("-", rest, term),
      added.length === 0
        ? offset
        : added.reduce((rest, term) => arithmetic.calculate("+", rest, term)),
    );
    return added.length === 0 ? total : arithmetic.calculate("+", total, offset);
  };

  const writeProduct = (value: Value, factor: bigint) =>
    arithmetic.calculate("*", new Symbolic("number", value), writeInteger(factor));

  const divideSum = (sum: IntegerSum, divisor: bigint): IntegerSum => {
    const wholes = [...sum.terms].filter((entry) => entry[1].factor % divisor === 0n);
    const whole = divideTerms({ terms: new Map(wholes), offset: sum.offset }, divisor);
    const rest = addSums(sum, whole, -divisor);
    if (rest.terms.size === 0) return whole;
    const limits = arithmetic.getLimits(writeSum(rest));
    if (limits.low !== undefined && limits.high !== undefined) {
      const least = divide(limits.low, divisor, "floor");
      if (least === divide(limits.high, divisor, "floor")) {
        return addSums(whole, getConstantSum(least));
      }
    }
    const common = getCommonDivisor(getCommonFactor(rest), divisor);
    const reduced = divideTerms(rest, common);
    const only = getOnlyTerm(reduced);
    const inner = only?.quotient;
    const dividend = inner
      ? addSums(readTerm(inner.dividend), getConstantSum(reduced.offset * inner.divisor))
      : reduced;
    const quotient = divideDown({
      dividend: getPresent(getIntegerTerm(writeSum(dividend))),
      divisor: (divisor / common) * (inner?.divisor ?? 1n),
      isPositive: limits.low !== undefined && limits.low >= 0n,
    });
    arithmetic.limit(new Symbolic("number", quotient), {
      low: limits.low === undefined ? undefined : divide(limits.low, divisor, "floor"),
      high: limits.high === undefined ? undefined : divide(limits.high, divisor, "floor"),
    });
    return addSums(whole, readTerm(quotient));
  };

  const isSumAtLeast = (sum: IntegerSum, least: bigint): JsValue => {
    if (sum.terms.size === 0) return sum.offset >= least;
    const factor = getCommonFactor(sum);
    const rest = divideTerms({ terms: sum.terms, offset: 0n }, factor);
    const bound = divide(least - sum.offset, factor, "ceil");
    const quotient = getOnlyTerm(rest)?.quotient;
    return quotient
      ? isSumAtLeast(readTerm(quotient.dividend), bound * quotient.divisor)
      : getRelation(">=", writeSum(rest), writeInteger(bound), heap.node);
  };

  const divideExactly = (dividend: JsValue, divisor: bigint): JsValue | undefined => {
    const sum = readSum(dividend);
    return sum.offset % divisor === 0n && getCommonFactor(sum) % divisor === 0n
      ? writeSum(divideTerms(sum, divisor))
      : undefined;
  };

  const divideWholes = (dividend: Value, divisor: bigint): JsValue | undefined => {
    const sum = readTerm(dividend);
    const isShifted = sum.offset < 0n || sum.offset >= divisor;
    return isShifted || [...sum.terms.values()].some((term) => term.factor % divisor === 0n)
      ? writeSum(divideSum(sum, divisor))
      : undefined;
  };

  return { divideExactly, divideSum, divideWholes, isSumAtLeast, readSum, writeSum };
};
