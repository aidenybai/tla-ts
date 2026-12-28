import { getPresent } from "../../get-present";
import {
  getArithmetic,
  FLIPPED,
  getKey,
  getOffset,
  getRelation,
  getNegated,
  getRounded,
  subtractFrom,
  divideDown,
  takeRemainder,
  type ArithmeticOperator,
  type Relation,
  type Rounding,
} from "./arithmetic";
import type { Heap } from "./heap";
import { createIntegerSums } from "./integer-sums";
import {
  getCommonDivisor,
  getPowerOfTen,
  getQuotientLimits,
  getResultLimits,
  isWithin,
} from "./limits";
import { getNumber, type Value } from "../proof-values";
import { getIntegerTerm, isUnknown, Quotient, Symbolic, type JsValue, type Limits } from "./values";

const LEAST_INT32 = -(2n ** 31n);
const MOST_INT32 = 2n ** 31n - 1n;

const MOST_DIVIDED = 2n ** 47n;

const COMPUTED = {
  "+": (left, right) => left + right,
  "-": (left, right) => left - right,
  "*": (left, right) => left * right,
  "/": (left, right) => left / right,
  "%": (left, right) => left % right,
} satisfies Record<ArithmeticOperator, (left: number, right: number) => number>;

const divideSize = (negative: Value, divisor: bigint) =>
  divideDown({ dividend: subtractFrom(0n, negative), divisor, isPositive: true });

/** Arithmetic that keeps the limits of its results, and drops an operation that they make useless. */
export const createBoundedArithmetic = (heap: Heap) => {
  const getLimits = (value: JsValue): Limits => {
    const term = getIntegerTerm(value);
    if (term === undefined) return {};
    return typeof term.constant === "bigint"
      ? { low: term.constant, high: term.constant }
      : heap.getLimits(term);
  };

  const limit = (value: JsValue, limits: Limits): JsValue => {
    if (!(value instanceof Symbolic)) return value;
    if (limits.low === undefined && limits.high === undefined) return value;
    if (limits.low === 0n && limits.high === 0n) {
      return new Symbolic("number", getNumber(0n), value.key);
    }
    if (limits.low === limits.high) return Number(limits.low);
    const opposite = getNegated(value.value);
    if (opposite) {
      const zero = { low: 0n, high: 0n };
      limit(new Symbolic("number", opposite), getResultLimits("-", zero, limits));
      return value;
    }
    const sum = getOffset(value.value);
    heap.setBounds(sum.base, {
      term: sum.base,
      low: limits.low === undefined ? undefined : limits.low - sum.offset,
      high: limits.high === undefined ? undefined : limits.high - sum.offset,
    });
    return value;
  };

  const divideExactly = (left: JsValue, right: number): JsValue | undefined => {
    if (!Number.isInteger(right)) return undefined;
    const divisor = BigInt(right);
    if (left instanceof Quotient && typeof left.divisor === "bigint" && divisor > 0n) {
      if (left.isRemainder) return undefined;
      const product = left.divisor * divisor;
      return isWithin(heap.getLimits(left.dividend), -MOST_DIVIDED, MOST_DIVIDED) &&
        product <= MOST_DIVIDED
        ? new Quotient(left.dividend, product, `(${left.key}) / ${right}`)
        : undefined;
    }
    if (!(left instanceof Symbolic) || left.type !== "number" || divisor <= 1n) return undefined;
    const divided = calculate("/", left, right);
    const isExact =
      !(divided instanceof Quotient) || heap.isKnown(heap.equals(calculate("%", left, right), 0));
    if (!isExact) return divided;
    const known = heap.getLimits(left.value);
    const low = getQuotientLimits(known, divisor, "ceil").low;
    const high = getQuotientLimits(known, divisor, "floor").high;
    const quotient = divided instanceof Quotient ? round("floor", divided) : divided;
    const isNonzero = (low !== undefined && low > 0n) || (high !== undefined && high < 0n);
    if (divisor === 10n && isNonzero && quotient instanceof Symbolic) {
      quotient.value.tenfold = left.value;
    }
    return limit(quotient, { low, high });
  };

  const cancel = (operator: "/" | "%", left: JsValue, right: number): JsValue | undefined => {
    const product = left instanceof Symbolic ? left.value.product : undefined;
    if (product === undefined || !Number.isInteger(right) || right === 0) return undefined;
    const most = getCommonDivisor(product.multiplier, BigInt(right));
    const common = /^10*$/.test(String(right)) ? getPowerOfTen(most) : most;
    if (common === 1n) return undefined;
    const rest = calculate(
      "*",
      new Symbolic("number", product.factor),
      Number(product.multiplier / common),
    );
    const divisor = right / Number(common);
    if (operator === "%") return calculate("*", calculate("%", rest, divisor), Number(common));
    return Math.abs(divisor) === 1
      ? calculate("*", rest, divisor)
      : calculate(operator, rest, divisor);
  };

  const takeQuotientRemainder = (left: JsValue, right: number): JsValue | undefined => {
    if (!(left instanceof Quotient) || !isNumber(left) || left.isRemainder) return undefined;
    if (!Number.isInteger(right) || right === 0 || typeof left.divisor !== "bigint") {
      return undefined;
    }
    const whole = Number(left.divisor) * Math.abs(right);
    const remainder = calculate("%", new Symbolic("number", left.dividend), whole);
    return remainder instanceof Symbolic
      ? new Quotient(remainder.value, left.divisor, `(${left.key}) % ${right}`, true)
      : undefined;
  };

  const calculate = (operator: ArithmeticOperator, left: JsValue, right: JsValue): JsValue => {
    if (typeof left === "number" && typeof right === "number") {
      return COMPUTED[operator](left, right);
    }
    const key = `(${getKey(left)}) ${operator} (${getKey(right)})`;
    const whole =
      operator === "/" && left instanceof Symbolic && Number.isInteger(right) && Number(right) > 1
        ? sums.divideExactly(left, BigInt(Number(right)))
        : undefined;
    if (whole !== undefined) return renameNumber(whole, key);
    if (operator === "/" || operator === "%") {
      const cancelled = cancel(operator, left, Number(right));
      if (cancelled !== undefined) return renameNumber(cancelled, key);
    }
    if (operator === "/") return getArithmetic(operator, left, right, heap.node);
    const dividend = getLimits(left);
    if (operator === "%") {
      const divisor = BigInt(Math.abs(Number(right)));
      if (isWithin(dividend, 0n, divisor - 1n)) return left;
      const term = getIntegerTerm(left);
      if (term === undefined) return getArithmetic(operator, left, right, heap.node);
      if (dividend.high !== undefined && dividend.high <= 0n) {
        const opposite = { dividend: subtractFrom(0n, term), divisor, isPositive: true };
        return limit(
          nameNumber(subtractFrom(0n, takeRemainder(opposite)), key),
          getResultLimits(operator, dividend, { high: divisor }),
        );
      }
      const isPositive = dividend.low !== undefined && dividend.low >= 0n;
      return limit(
        nameNumber(takeRemainder({ dividend: term, divisor, isPositive }), key),
        getResultLimits(operator, dividend, { high: divisor }),
      );
    }
    const limits = getResultLimits(operator, dividend, getLimits(right));
    return limit(getArithmetic(operator, left, right, heap.node), limits);
  };

  const round = (rounding: Rounding, value: Symbolic | Quotient): JsValue => {
    if (!(value instanceof Quotient && typeof value.divisor === "bigint")) {
      return getRounded(rounding, value, heap.node);
    }
    const limits = heap.getLimits(value.dividend);
    const isPositive = limits.low !== undefined && limits.low >= 0n;
    const isNegative = limits.high !== undefined && limits.high <= 0n;
    const key = `${rounding} ${value.key}`;
    const divisor = value.divisor;
    const wholes =
      rounding === "floor" || (rounding === "trunc" && isPositive)
        ? sums.divideWholes(value.dividend, divisor)
        : undefined;
    if (wholes !== undefined) {
      return limit(renameNumber(wholes, key), getQuotientLimits(limits, divisor, rounding));
    }
    const rounded =
      rounding === "floor" || (rounding === "trunc" && isPositive)
        ? nameNumber(divideDown({ dividend: value.dividend, divisor, isPositive }), key)
        : rounding === "trunc" && isNegative
          ? nameNumber(subtractFrom(0n, divideSize(value.dividend, divisor)), key)
          : getRounded(rounding, value, heap.node);
    return limit(rounded, getQuotientLimits(limits, value.divisor, rounding));
  };

  const relateQuotient = (
    relation: Relation,
    left: JsValue,
    right: JsValue,
  ): JsValue | undefined => {
    if (right instanceof Quotient) {
      return left instanceof Quotient ? undefined : relateQuotient(FLIPPED[relation], right, left);
    }
    if (!(left instanceof Quotient) || !isNumber(left)) return undefined;
    if (isUnknown(right) || getIntegerTerm(right) === undefined) return undefined;
    return getRelation(
      relation,
      new Symbolic("number", left.dividend),
      calculate("*", right, Number(left.divisor)),
      heap.node,
    );
  };

  const roundHalf = (value: Quotient): JsValue | undefined => {
    const divisor = value.divisor;
    if (typeof divisor !== "bigint" || value.isRemainder || divisor > MOST_DIVIDED)
      return undefined;
    if (!isWithin(heap.getLimits(value.dividend), -MOST_DIVIDED, MOST_DIVIDED)) return undefined;
    const scale = divisor % 2n === 0n ? 1 : 2;
    const size = Number(divisor) * scale;
    const scaled = calculate("*", new Symbolic("number", value.dividend), scale);
    const raised = calculate("/", calculate("+", scaled, size / 2), size);
    const key = `round ${value.key}`;
    if (typeof raised === "number") return renameNumber(Math.floor(raised), key);
    return renameNumber(raised instanceof Quotient ? round("floor", raised) : raised, key);
  };

  const toInt32 = (value: Symbolic | Quotient): JsValue => {
    const whole = round("trunc", value);
    if (!(whole instanceof Symbolic)) return Number(whole) | 0;
    if (typeof whole.value.constant === "bigint") return Number(whole.value.constant) | 0;
    const isSmall =
      heap.test(getRelation(">=", whole, Number(LEAST_INT32), heap.node)) &&
      heap.test(getRelation("<=", whole, Number(MOST_INT32), heap.node));
    if (isSmall) return whole;
    const raised = getArithmetic("-", whole, Number(LEAST_INT32), heap.node);
    const turns = new Quotient(getPresent(getIntegerTerm(raised)), 2n ** 32n);
    return limit(
      getArithmetic(
        "-",
        whole,
        getArithmetic("*", getRounded("floor", turns, heap.node), 2 ** 32, heap.node),
        heap.node,
      ),
      { low: LEAST_INT32, high: MOST_INT32 },
    );
  };

  const invert = (value: JsValue): JsValue => {
    if (!isNumber(value)) return undefined;
    if (value instanceof Symbolic && value.value.inverted) {
      return nameNumber(value.value.inverted, `~${value.key}`);
    }
    const whole = toInt32(value);
    if (!(whole instanceof Symbolic)) return ~Number(whole);
    const inverted = calculate("-", -1, whole);
    if (inverted instanceof Symbolic) inverted.value.inverted = whole.value;
    return renameNumber(inverted, `~${value.key}`);
  };

  const applyBitwise = (
    symbol: string | undefined,
    left: JsValue,
    right: JsValue,
  ): JsValue | undefined => {
    const result = findBitwise(symbol, left, right);
    return renameNumber(result, `${getKey(left)} ${symbol} ${getKey(right)}`);
  };

  const findBitwise = (
    symbol: string | undefined,
    left: JsValue,
    right: JsValue,
  ): JsValue | undefined => {
    if (!isNumber(left)) {
      return (symbol === "|" || symbol === "&" || symbol === "^") && isNumber(right)
        ? findBitwise(symbol, right, left)
        : undefined;
    }
    if (typeof right !== "number") return undefined;
    const bits = right | 0;
    if (symbol === "&") {
      if (bits <= 0 || (bits & (bits + 1)) !== 0) return undefined;
      const whole = toInt32(left);
      if (!(whole instanceof Symbolic)) return Number(whole) & bits;
      const remainder = calculate("%", whole, bits + 1);
      return heap.test(getRelation(">=", remainder, 0, heap.node))
        ? remainder
        : calculate("+", remainder, bits + 1);
    }
    if (bits === 0 && symbol !== ">>>") {
      return symbol === "|" || symbol === "^" || symbol === "<<" || symbol === ">>"
        ? toInt32(left)
        : undefined;
    }
    if (symbol !== ">>" && symbol !== ">>>") return undefined;
    const whole = toInt32(left);
    if (!(whole instanceof Symbolic)) {
      return symbol === ">>" ? Number(whole) >> right : Number(whole) >>> right;
    }
    if (symbol === ">>>" && !heap.test(getRelation(">=", whole, 0, heap.node))) return undefined;
    return (bits & 31) === 0
      ? whole
      : round("floor", new Quotient(whole.value, 2n ** BigInt(bits & 31)));
  };

  const sums = createIntegerSums(heap, { calculate, getLimits, limit });

  return {
    applyBitwise,
    calculate,
    divideExactly,
    getLimits,
    invert,
    limit,
    relateQuotient,
    round,
    roundHalf,
    sums,
    takeQuotientRemainder,
  };
};

const nameNumber = (value: Value, key: string): JsValue =>
  typeof value.constant === "bigint" && value.constant !== 0n
    ? Number(value.constant)
    : new Symbolic("number", value, key);

const renameNumber = (value: JsValue, key: string): JsValue =>
  value instanceof Symbolic || value === 0
    ? nameNumber(getPresent(getIntegerTerm(value)), key)
    : value instanceof Quotient
      ? new Quotient(value.dividend, value.divisor, key, value.isRemainder)
      : value;

const isNumber = (value: JsValue): value is Symbolic | Quotient =>
  !isUnknown(value) &&
  ((value instanceof Symbolic && value.type === "number") ||
    (value instanceof Quotient && typeof value.divisor === "bigint"));
