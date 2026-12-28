import type ts from "@typescript/typescript6";
import { TlaTypeScriptError } from "../../errors";
import { getPresent } from "../../get-present";
import { formatProofString } from "../proof-domains";
import {
  AT_LEAST,
  AT_MOST,
  EQUAL,
  LESS,
  MINUS,
  MORE,
  PLUS,
  TIMES,
  UNEQUAL,
  getApplication,
  getBinary,
  getConditional,
  getNot,
  getNumber,
  simple,
  type BinaryOperator,
  type TextLength,
  type Value,
  type Division,
} from "../proof-values";
import { divide, getCommonDivisor } from "./limits";
import {
  createUnknown,
  getIntegerTerm,
  isPrimitive,
  isUnknown,
  JsObject,
  Quotient,
  Symbolic,
  type JsValue,
  type Range,
  type Sides,
  type Block,
} from "./values";

export type ArithmeticOperator = "+" | "-" | "*" | "/" | "%";

export type Relation = "<" | "<=" | ">" | ">=";

export type Rounding = "trunc" | "floor" | "ceil";

const ARITHMETIC = { "+": PLUS, "-": MINUS, "*": TIMES } satisfies Partial<
  Record<ArithmeticOperator, BinaryOperator>
>;

const OPPOSITES = new Map([
  [EQUAL, UNEQUAL],
  [UNEQUAL, EQUAL],
  [LESS, AT_LEAST],
  [AT_LEAST, LESS],
  [MORE, AT_MOST],
  [AT_MOST, MORE],
]);

const RELATIONS = { "<": LESS, "<=": AT_MOST, ">": MORE, ">=": AT_LEAST } satisfies Record<
  Relation,
  BinaryOperator
>;

const ZERO = getNumber(0n);
const ONE = getNumber(1n);

/** No integer's text has more digits: JavaScript writes a larger one with an exponent. */
export const MOST_DIGITS = 21;

const isNegativeZero = (value: JsValue) => Object.is(value, -0);

const createNumber = (value: Value, key?: string) => new Symbolic("number", value, key);

export const getKey = (value: JsValue) =>
  value instanceof Symbolic || value instanceof Quotient ? value.key : String(value);

const isConstant = (value: Value, constant: bigint) => value.constant === constant;

interface Line {
  base: Value;
  isNegated: boolean;
  offset: bigint;
}

const getLine = (value: Value): Line => {
  if (value.shift) {
    return { base: value.shift.integer, isNegated: false, offset: value.shift.offset };
  }
  if (typeof value.difference?.left.constant === "bigint") {
    return {
      base: value.difference.right,
      isNegated: true,
      offset: value.difference.left.constant,
    };
  }
  const factor = value.product && getNegated(value.product.factor);
  return value.product && factor
    ? {
        base: simplify("*", factor, getNumber(value.product.multiplier)),
        isNegated: true,
        offset: 0n,
      }
    : { base: value, isNegated: false, offset: 0n };
};

const isOpposite = (line: Line) => line.isNegated && line.offset === 0n;

/** The integer that a value is 0 minus. */
export const getNegated = (value: Value): Value | undefined => {
  const line = getLine(value);
  return isOpposite(line) ? line.base : undefined;
};

const addOffset = (base: Value, offset: bigint) =>
  offset < 0n ? simplify("-", base, getNumber(-offset)) : simplify("+", base, getNumber(offset));

/** A constant minus an integer. */
export const subtractFrom = (offset: bigint, base: Value): Value => {
  const line = getLine(base);
  if (line.isNegated) return addOffset(line.base, offset - line.offset);
  if (base.shift) return subtractFrom(offset - base.shift.offset, base.shift.integer);
  if (base.difference) {
    return addOffset(simplify("-", base.difference.right, base.difference.left), offset);
  }
  if (offset === 0n && base.product) {
    return simplify("*", subtractFrom(0n, base.product.factor), getNumber(base.product.multiplier));
  }
  const left = getNumber(offset);
  return { ...getBinary(MINUS, left, base), difference: { left, right: base } };
};

const addBases = (left: Value, right: Value) =>
  left.text < right.text ? simplify("+", left, right) : simplify("+", right, left);

const simplifySum = (operator: "+" | "-", left: Value, right: Value): Value | undefined => {
  const second = getLine(right);
  const isAdded = operator === "+";
  if (typeof left.constant === "bigint" && !isAdded) {
    return second.isNegated
      ? addOffset(second.base, left.constant - second.offset)
      : subtractFrom(left.constant - second.offset, second.base);
  }
  const first = getLine(left);
  if (typeof right.constant === "bigint") {
    return first.isNegated
      ? subtractFrom(first.offset + (isAdded ? right.constant : -right.constant), first.base)
      : undefined;
  }
  if (!isOpposite(first) && !isOpposite(second)) return undefined;
  const offset = first.offset + (isAdded ? second.offset : -second.offset);
  if (second.isNegated === isAdded) {
    return first.isNegated
      ? subtractFrom(offset, addBases(first.base, second.base))
      : addOffset(simplify("-", first.base, second.base), offset);
  }
  return first.isNegated
    ? addOffset(simplify("-", second.base, first.base), offset)
    : addOffset(addBases(first.base, second.base), offset);
};

const simplify = (operator: "+" | "-" | "*", left: Value, right: Value): Value => {
  if (operator === "*") {
    if (isConstant(left, 0n) || isConstant(right, 0n)) return ZERO;
    if (isConstant(left, 1n)) return right;
    if (isConstant(right, 1n)) return left;
  } else {
    if (isConstant(right, 0n)) return left;
    if (operator === "+" && isConstant(left, 0n)) return right;
    if (typeof right.constant === "bigint" && right.constant < 0n) {
      return simplify(operator === "+" ? "-" : "+", left, getNumber(-right.constant));
    }
    if (operator === "-" && isConstant(left, 0n) && right.opposite) return right.opposite;
    if (operator === "-" && left.text === right.text) return ZERO;
  }
  if (operator === "*" && typeof right.constant === "bigint" && right.constant < 0n) {
    return simplify("*", subtractFrom(0n, left), getNumber(-right.constant));
  }
  if (operator !== "-" && typeof left.constant === "bigint" && right.constant === undefined) {
    return simplify(operator, right, left);
  }
  if (operator !== "*" && left.shift && typeof right.constant === "bigint") {
    const offset = operator === "+" ? right.constant : -right.constant;
    if (left.shift.offset === -offset) return left.shift.integer;
  }
  if (operator === "*" && left.product && typeof right.constant === "bigint") {
    return simplify("*", left.product.factor, getNumber(left.product.multiplier * right.constant));
  }
  const whole = operator === "+" ? (joinDivision(left, right) ?? joinDivision(right, left)) : null;
  if (whole) return whole;
  const rest = operator === "-" ? getRest(left, right) : undefined;
  if (rest?.isPositive) return rest.remainder;
  const sum = operator === "*" ? undefined : simplifySum(operator, left, right);
  if (sum) return sum;
  const result = getBinary(ARITHMETIC[operator], left, right);
  if (operator === "-") result.difference = { left, right };
  if (operator !== "*" && typeof right.constant === "bigint") {
    result.shift = { integer: left, offset: operator === "+" ? right.constant : -right.constant };
  }
  if (operator === "*" && typeof right.constant === "bigint") {
    result.product = { factor: left, multiplier: right.constant };
  }
  return result;
};

const joinDivision = (product: Value, rest: Value): Value | undefined => {
  const quotient = product.product?.factor.quotient;
  const scale = rest.product?.multiplier ?? 1n;
  const remainder = (rest.product?.factor ?? rest).remainder;
  if (!quotient?.isPositive || remainder === undefined) return undefined;
  const isWhole = quotient.dividend.text === remainder.dividend.text;
  const inner = isWhole ? undefined : remainder.dividend.quotient;
  if (!isWhole && inner?.dividend.text !== quotient.dividend.text) return undefined;
  return quotient.divisor === remainder.divisor * (inner?.divisor ?? 1n) &&
    product.product?.multiplier === remainder.divisor * scale
    ? simplify("*", remainder.dividend, getNumber(scale))
    : undefined;
};

/** The terms that a value is made of. */
export const getText = (value: JsValue) =>
  value instanceof Symbolic
    ? value.value.text
    : value instanceof Quotient
      ? `${value.dividend.text} / ${typeof value.divisor === "bigint" ? value.divisor : value.divisor.text}`
      : String(value instanceof JsObject ? value.id : value);

const relate = (operator: BinaryOperator, left: Value, right: Value): Value => {
  const value = getBinary(operator, left, right);
  const negated = getBinary(getPresent(OPPOSITES.get(operator)), left, right);
  value.negated = negated;
  negated.negated = value;
  return value;
};

const listBlocks = (dividend: Value, divisor: bigint): readonly Block[] => {
  const quotient = dividend.quotient;
  const product = dividend.product;
  return [
    { integer: dividend, from: 1n, to: divisor },
    ...(quotient
      ? [{ integer: quotient.dividend, from: quotient.divisor, to: quotient.divisor * divisor }]
      : []),
    ...(product
      ? listBlocks(product.factor, divisor / getCommonDivisor(product.multiplier, divisor))
      : []),
  ];
};

export const getOffset = (value: Value) => {
  const line = getLine(value);
  if (line.isNegated) return { base: `-(${line.base.text})`, offset: line.offset };
  const difference = /^(\d+) - (.+)$/.exec(value.text);
  if (difference !== null && value.operator === "-") {
    return { base: `-(${difference[2]})`, offset: BigInt(difference[1]) };
  }
  const sum = /^(.+) ([+-]) (\d+)$/.exec(value.text);
  if (sum === null || value.operator !== sum[2]) return { base: value.text, offset: 0n };
  return { base: sum[1], offset: BigInt(`${sum[2]}${sum[3]}`) };
};

const getBase = (value: Value) => {
  const integer = value.shift?.integer ?? value;
  return integer.text === getOffset(value).base ? integer : undefined;
};

const getRange = (low: Value, high: Value): Range | undefined => {
  if (/^-?\d+$/.test(low.text)) {
    const sum = getOffset(high);
    return { term: sum.base, integer: getBase(high), low: BigInt(low.text) - sum.offset + 1n };
  }
  if (!/^-?\d+$/.test(high.text)) return undefined;
  const most = BigInt(high.text) - 1n;
  const integer = low.absolute ?? low;
  const sum = getOffset(integer);
  return {
    term: sum.base,
    integer: getBase(integer),
    low: low.absolute && -most - sum.offset,
    high: most - sum.offset,
  };
};

const getSwapped = (isSwapped: boolean, left: Value, right: Value): [Value, Value] =>
  isSwapped ? [right, left] : [left, right];

/** The key of a test whether an integer is less than another. */
export const getOrderKey = (sides: Sides) => `${sides.left} < ${sides.right}`;

/** The key of a test whether two values are equal. */
export const getEqualityKey = (sides: Sides) => [sides.left, sides.right].sort().join(" = ");

export const negate = (value: JsValue): JsValue =>
  value instanceof Symbolic
    ? new Symbolic(
        "boolean",
        getNot(value.value),
        value.key,
        !value.isNegated,
        value.range,
        undefined,
        value.sides,
      )
    : value !== true;

/** A test of a value that the host picks, which may go either way. */
export const createUnknownTest = (name: string, left: JsValue, right: JsValue) =>
  createUnknown([left, right].map(getText).join(` ${name} `), "boolean");

const createEquality = (left: Value, right: Value, range?: Range): JsValue => {
  const value = relate(EQUAL, left, right);
  const sides = { left: left.text, right: right.text };
  return typeof value.constant === "boolean"
    ? value.constant
    : new Symbolic("boolean", value, getEqualityKey(sides), false, range, undefined, sides);
};

const createNumberEquality = (left: Value, right: bigint): JsValue => {
  if (typeof left.constant === "bigint") return left.constant === right;
  const line = getLine(left);
  if (line.isNegated) return createNumberEquality(line.base, line.offset - right);
  if (left.difference && right === 0n) {
    return createEquality(left.difference.left, left.difference.right);
  }
  if (left.quotient?.isPositive && right === 0n) {
    return compareIntegers("<", left.quotient.dividend, getNumber(left.quotient.divisor));
  }
  const shift = left.shift;
  if (shift && (shift.integer.remainder || shift.integer.quotient || shift.integer.product)) {
    return createNumberEquality(shift.integer, right - shift.offset);
  }
  if (left.product) {
    const product = left.product;
    return (
      right % product.multiplier === 0n &&
      createNumberEquality(product.factor, right / product.multiplier)
    );
  }
  const sum = getOffset(left);
  const value = right - sum.offset;
  const division = right === 0n ? left.remainder : undefined;
  return createEquality(left, getNumber(right), {
    term: sum.base,
    low: value,
    high: value,
    integer: getBase(left),
    blocks: division && listBlocks(division.dividend, division.divisor),
  });
};

/** Whether a value is truthy, as a boolean that may depend on the state. */
export const getTruth = (value: JsValue): JsValue => {
  if (value instanceof JsObject) return true;
  if (value instanceof Symbolic && value.parts !== undefined) return value.parts.length > 0;
  if (isUnknown(value)) {
    return value instanceof Symbolic && value.type === "boolean"
      ? value
      : createUnknownTest("is true", value, undefined);
  }
  if (value instanceof Quotient) return negate(createNumberEquality(value.dividend, 0n));
  if (!(value instanceof Symbolic)) return Boolean(value);
  if (value.type === "boolean") return value;
  if (value.type === "opaque") return createUnknownTest("is true", value, undefined);
  return negate(
    value.type === "number"
      ? createNumberEquality(value.value, 0n)
      : createEquality(value.value, simple('""')),
  );
};

/** What === gives a quotient and a number, when a formula of integers can tell. */
export const getQuotientEquality = (quotient: Quotient, number: number): JsValue | undefined =>
  Number.isInteger(number) && typeof quotient.divisor === "bigint"
    ? createNumberEquality(quotient.dividend, quotient.divisor * BigInt(number))
    : undefined;

const getRest = (integer: Value, product: Value) => {
  const quotient = product.product?.factor.quotient;
  return quotient?.dividend.text === integer.text &&
    quotient.divisor === product.product?.multiplier
    ? { remainder: takeRemainder(quotient), isPositive: quotient.isPositive }
    : undefined;
};

const compareRounded = (part: Value, whole: Value): JsValue | undefined => {
  const rest = getRest(whole, part);
  if (rest) return createNumberEquality(rest.remainder, 0n);
  return part.remainder?.isPositive && part.remainder.dividend.text === whole.text
    ? compareIntegers("<", whole, getNumber(part.remainder.divisor))
    : undefined;
};

const compareProducts = (left: Value, right: Value): JsValue => {
  if (left.text === right.text) return true;
  const first = getLine(left);
  const second = getLine(right);
  if (first.isNegated && second.isNegated) {
    return compareProducts(
      addOffset(second.base, first.offset),
      addOffset(first.base, second.offset),
    );
  }
  const rounded =
    compareRounded(left, right) ??
    compareRounded(right, left) ??
    (first.isNegated || second.isNegated
      ? (compareRounded(simplify("-", ZERO, left), simplify("-", ZERO, right)) ??
        compareRounded(simplify("-", ZERO, right), simplify("-", ZERO, left)))
      : undefined);
  if (rounded !== undefined) return rounded;
  const common = getCommonDivisor(left.product?.multiplier ?? 1n, right.product?.multiplier ?? 1n);
  if (common === 1n) {
    return first.isNegated || second.isNegated
      ? createNumberEquality(
          addBases(first.base, second.base),
          first.isNegated ? first.offset - second.offset : second.offset - first.offset,
        )
      : createEquality(left, right);
  }
  const [firstPart, secondPart] = [left, right].map((value) =>
    value.product
      ? simplify("*", value.product.factor, getNumber(value.product.multiplier / common))
      : value,
  );
  return compareProducts(firstPart, secondPart);
};

/** What === gives two values of which one depends on the state. */
export const getEquality = (left: JsValue, right: JsValue, node: ts.Node): JsValue => {
  if (left instanceof Symbolic && right instanceof Symbolic) {
    const first = getOffset(left.value);
    const second = getOffset(right.value);
    return first.base === second.base
      ? first.offset === second.offset
      : compareProducts(left.value, right.value);
  }
  const symbolic = left instanceof Symbolic ? left : right;
  const other = left instanceof Symbolic ? right : left;
  if (!(symbolic instanceof Symbolic) || other instanceof Quotient) {
    throw new TlaTypeScriptError(
      "tla-ts can't prove a comparison with a quotient: round it with Math.trunc or Math.floor",
      node,
    );
  }
  if (typeof other === "boolean") return other ? symbolic : negate(symbolic);
  if (typeof other === "string") {
    return createEquality(symbolic.value, simple(formatProofString(other, node)));
  }
  return Number.isInteger(other) && createNumberEquality(symbolic.value, BigInt(Number(other)));
};

const toNumber = (value: JsValue, node: ts.Node): JsValue => {
  if (!(value instanceof Symbolic) || value.type === "number") {
    return isPrimitive(value) && typeof value !== "number" ? Number(value) : value;
  }
  if (value.type === "opaque") {
    throw new TlaTypeScriptError(
      `tla-ts can't prove arithmetic on ${value.value.text.slice(1)}, whose type says nothing about it`,
      node,
    );
  }
  if (value.type === "string") {
    throw new TlaTypeScriptError("tla-ts can't prove a string's conversion to a number", node);
  }
  return createNumber(getConditional(value.value, ONE, ZERO));
};

/** The formula of what an integer leaves after a division. */
export const takeRemainder = (division: Division): Value => {
  if (division.divisor === 1n) return ZERO;
  const inner = division.dividend.remainder;
  if (inner && inner.divisor % division.divisor === 0n) {
    return takeRemainder({ ...inner, divisor: division.divisor });
  }
  const remainder = getApplication("Remainder", [division.dividend, getNumber(division.divisor)]);
  remainder.remainder = division;
  return remainder;
};

/** The formula of a division that is rounded down. */
export const divideDown = (division: Division): Value => {
  const dividend = division.dividend;
  const divisor = division.divisor;
  if (divisor === 1n) return dividend;
  if (typeof dividend.constant === "bigint") {
    return getNumber(divide(dividend.constant, divisor, "floor"));
  }
  if (dividend.quotient) {
    return divideDown({ ...dividend.quotient, divisor: dividend.quotient.divisor * divisor });
  }
  const inner = dividend.remainder;
  if (inner?.isPositive && inner.divisor % divisor === 0n) {
    return takeRemainder({
      dividend: divideDown({ ...inner, divisor }),
      divisor: inner.divisor / divisor,
      isPositive: true,
    });
  }
  const quotient = getApplication("FloorDiv", [dividend, getNumber(divisor)]);
  quotient.quotient = division;
  return quotient;
};

/** What an arithmetic operator gives two numbers of which one depends on the state. */
export const getArithmetic = (
  operator: ArithmeticOperator,
  leftValue: JsValue,
  rightValue: JsValue,
  node: ts.Node,
): JsValue => {
  const left = toNumber(leftValue, node);
  const right = toNumber(rightValue, node);
  if (Number.isNaN(left) || Number.isNaN(right)) return NaN;
  const leftTerm = getIntegerTerm(left);
  const rightTerm = getIntegerTerm(right);
  if (leftTerm === undefined || rightTerm === undefined || [left, right].some(isNegativeZero)) {
    throw new TlaTypeScriptError(
      `tla-ts can't prove ${operator} of a number that may not be an integer`,
      node,
    );
  }
  const key = `(${getKey(left)}) ${operator} (${getKey(right)})`;
  if (operator === "/" || operator === "%") {
    if (typeof right !== "number") {
      throw new TlaTypeScriptError(
        `tla-ts can't prove ${operator} by a number that the state or a parameter gives`,
        node,
      );
    }
    if (!Number.isInteger(right) || right === 0) {
      throw new TlaTypeScriptError(`tla-ts can't prove a division by ${right}`, node);
    }
    const divisor = BigInt(Math.abs(right));
    if (operator === "%") {
      if (divisor === 1n) return createNumber(ZERO, key);
      return createNumber(takeRemainder({ dividend: leftTerm, divisor, isPositive: false }), key);
    }
    return new Quotient(right > 0 ? leftTerm : getBinary(MINUS, ZERO, leftTerm), divisor, key);
  }
  const first = getOffset(leftTerm);
  const second = getOffset(rightTerm);
  if (operator === "-" && first.base === second.base) {
    const difference = Number(first.offset - second.offset);
    return difference === 0 && getKey(left) !== getKey(right)
      ? createNumber(ZERO, key)
      : difference;
  }
  const result = simplify(operator, leftTerm, rightTerm);
  const length = leftTerm.textLength ?? rightTerm.textLength;
  const added = [leftTerm, rightTerm].find((term) => typeof term.constant === "bigint")?.constant;
  if (
    length &&
    typeof added === "bigint" &&
    (operator === "+" || (operator === "-" && leftTerm.textLength))
  ) {
    const letters = length.letters + Number(added) * (operator === "+" ? 1 : -1);
    return createNumber({ ...result, textLength: { integer: length.integer, letters } }, key);
  }
  return createNumber(result, key);
};

/** Whether a formula of integers can hold a number. */
export const isFormulaNumber = (value: JsValue) =>
  value instanceof Symbolic ||
  (isPrimitive(value) &&
    (Number.isNaN(Number(value)) ||
      (Number.isInteger(Number(value)) && !isNegativeZero(Number(value)))));

export const FLIPPED = { "<": ">", "<=": ">=", ">": "<", ">=": "<=" } satisfies Record<
  Relation,
  Relation
>;

const compareLength = (
  relation: Relation,
  length: TextLength,
  number: number,
  node: ts.Node,
): JsValue => {
  const isStrict = relation === "<=" || relation === ">";
  const digits = number - length.letters + (isStrict ? 1 : 0);
  const isLong =
    digits <= 1 ||
    (digits <= MOST_DIGITS &&
      getRelation(">=", new Symbolic("number", length.integer), 10 ** (digits - 1), node));
  return relation.startsWith(">") ? isLong : negate(isLong);
};

/** What a relation gives two numbers of which one depends on the state. */
export const getRelation = (
  relation: Relation,
  leftValue: JsValue,
  rightValue: JsValue,
  node: ts.Node,
): JsValue => {
  if (isUnknown(leftValue) || isUnknown(rightValue)) {
    return createUnknownTest(relation, leftValue, rightValue);
  }
  const left = toNumber(leftValue, node);
  const right = toNumber(rightValue, node);
  if (Number.isNaN(left) || Number.isNaN(right)) return false;
  if (left === Infinity || right === -Infinity) return relation.startsWith(">");
  if (left === -Infinity || right === Infinity) return relation.startsWith("<");
  const leftTerm = getIntegerTerm(left);
  const rightTerm = getIntegerTerm(right);
  if (leftTerm === undefined || rightTerm === undefined) {
    throw new TlaTypeScriptError(
      `tla-ts can't prove ${relation} of a number that may not be an integer`,
      node,
    );
  }
  if (leftTerm.textLength && typeof right === "number") {
    return compareLength(relation, leftTerm.textLength, right, node);
  }
  if (rightTerm.textLength && typeof left === "number") {
    return compareLength(FLIPPED[relation], rightTerm.textLength, left, node);
  }
  return compareIntegers(relation, leftTerm, rightTerm);
};

const compareIntegers = (relation: Relation, leftTerm: Value, rightTerm: Value): JsValue => {
  if (
    typeof leftTerm.constant === "bigint" &&
    (rightTerm.difference || rightTerm.quotient || rightTerm.product || rightTerm.absolute)
  ) {
    return compareIntegers(FLIPPED[relation], rightTerm, leftTerm);
  }
  if (leftTerm.difference && isConstant(rightTerm, 0n)) {
    return compareIntegers(relation, leftTerm.difference.left, leftTerm.difference.right);
  }
  if (typeof leftTerm.constant === "bigint" && typeof rightTerm.constant === "bigint") {
    return leftTerm.constant === rightTerm.constant
      ? relation.endsWith("=")
      : leftTerm.constant < rightTerm.constant === relation.startsWith("<");
  }
  const leftLine = getLine(leftTerm);
  const rightLine = getLine(rightTerm);
  if (leftLine.isNegated && typeof rightTerm.constant === "bigint") {
    return compareIntegers(
      FLIPPED[relation],
      leftLine.base,
      getNumber(leftLine.offset - rightTerm.constant),
    );
  }
  if (leftLine.isNegated && rightLine.isNegated) {
    return compareIntegers(
      relation,
      addOffset(rightLine.base, leftLine.offset),
      addOffset(leftLine.base, rightLine.offset),
    );
  }
  const isPast = relation === "<=" || relation === ">";
  if (leftTerm.absolute && typeof rightTerm.constant === "bigint" && isPast) {
    return compareIntegers(
      relation === "<=" ? "<" : ">=",
      leftTerm,
      getNumber(rightTerm.constant + 1n),
    );
  }
  if (leftTerm.quotient && typeof rightTerm.constant === "bigint") {
    return compareIntegers(
      relation.startsWith("<") ? "<" : ">=",
      leftTerm.quotient.dividend,
      getNumber((rightTerm.constant + (isPast ? 1n : 0n)) * leftTerm.quotient.divisor),
    );
  }
  if (getRest(rightTerm, leftTerm) !== undefined) {
    return compareIntegers(FLIPPED[relation], rightTerm, leftTerm);
  }
  const rest = getRest(leftTerm, rightTerm);
  if (rest?.isPositive) {
    if (relation === "<" || relation === ">=") return relation === ">=";
    const isExact = createNumberEquality(rest.remainder, 0n);
    return relation === "<=" ? isExact : negate(isExact);
  }
  if (leftTerm.product && typeof rightTerm.constant === "bigint") {
    const product = leftTerm.product;
    const isLess = relation === "<" || relation === ">=";
    const isPositive = product.multiplier > 0n;
    return compareIntegers(
      isPositive ? relation : FLIPPED[relation],
      product.factor,
      getNumber(
        divide(
          isPositive ? rightTerm.constant : -rightTerm.constant,
          isPositive ? product.multiplier : -product.multiplier,
          isLess === isPositive ? "ceil" : "floor",
        ),
      ),
    );
  }
  if (leftLine.isNegated !== rightLine.isNegated && typeof leftTerm.constant !== "bigint") {
    return compareIntegers(
      leftLine.isNegated ? FLIPPED[relation] : relation,
      addBases(leftLine.base, rightLine.base),
      getNumber(
        leftLine.isNegated
          ? leftLine.offset - rightLine.offset
          : rightLine.offset - leftLine.offset,
      ),
    );
  }
  const isReflexive = relation.endsWith("=");
  const first = getOffset(leftTerm);
  const second = getOffset(rightTerm);
  if (first.base === second.base) {
    return first.offset === second.offset
      ? isReflexive
      : first.offset < second.offset === relation.startsWith("<");
  }
  const [low, high] = getSwapped(relation === ">" || relation === "<=", leftTerm, rightTerm);
  const value = relate(RELATIONS[relation], leftTerm, rightTerm);
  const sides = { left: low.text, right: high.text };
  return typeof value.constant === "boolean"
    ? value.constant
    : new Symbolic(
        "boolean",
        value,
        getOrderKey(sides),
        isReflexive,
        getRange(low, high),
        undefined,
        sides,
      );
};

const DIVISIONS = {
  trunc: "TruncDiv",
  floor: "FloorDiv",
  ceil: "CeilDiv",
} satisfies Record<Rounding, string>;

/** What Math.trunc, Math.floor and Math.ceil give a number that depends on the state. */
export const getRounded = (
  rounding: Rounding,
  value: Symbolic | Quotient,
  node: ts.Node,
): JsValue => {
  if (!(value instanceof Quotient)) return toNumber(value, node);
  if (typeof value.divisor !== "bigint") {
    throw new TlaTypeScriptError(
      "tla-ts can't prove a division by a number that the state or a parameter gives",
      node,
    );
  }
  const dividend = value.dividend.constant;
  return createNumber(
    typeof dividend === "bigint"
      ? getNumber(divide(dividend, value.divisor, rounding))
      : rounding === "floor"
        ? divideDown({ dividend: value.dividend, divisor: value.divisor, isPositive: false })
        : getApplication(DIVISIONS[rounding], [value.dividend, getNumber(value.divisor)]),
    `${rounding} ${value.key}`,
  );
};
