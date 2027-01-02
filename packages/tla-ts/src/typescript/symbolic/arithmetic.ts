import type ts from "@typescript/typescript6";
import { TlaUnknownValueError } from "../../errors";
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
  type Value,
} from "../proof-values";
import { ask } from "./unknown-samples";
import {
  createUnknown,
  getIntegerTerm,
  getIdentity,
  getOpaqueName,
  isOpaque,
  isPrimitive,
  isUnknown,
  JsObject,
  Quotient,
  Symbolic,
  type JsValue,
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

const isNegativeZero = (value: JsValue) => Object.is(value, -0);

const createNumber = (value: Value) => new Symbolic("number", value);

const getText = (value: JsValue) =>
  value instanceof Symbolic
    ? getIdentity(value)
    : value instanceof Quotient
      ? value.dividend.text
      : String(value instanceof JsObject ? value.id : value);

const relate = (operator: BinaryOperator, left: Value, right: Value): Value => {
  const value = getBinary(operator, left, right);
  const negated = getBinary(getPresent(OPPOSITES.get(operator)), left, right);
  value.negated = negated;
  negated.negated = value;
  return value;
};

export const getOffset = (value: Value) => {
  const sum = /^(.+) ([+-]) (\d+)$/.exec(value.text);
  if (sum === null || value.operator !== sum[2]) return { base: value.text, offset: 0n };
  return { base: sum[1], offset: BigInt(`${sum[2]}${sum[3]}`) };
};

const getSwapped = (isSwapped: boolean, left: Value, right: Value): [Value, Value] =>
  isSwapped ? [right, left] : [left, right];

const createTest = (value: Value, key: string, options: { isNegated: boolean }): JsValue =>
  typeof value.constant === "boolean"
    ? value.constant
    : new Symbolic("boolean", value, key, options.isNegated);

export const negate = (value: JsValue): JsValue =>
  value instanceof Symbolic
    ? new Symbolic("boolean", getNot(value.value), value.key, !value.isNegated, value.questions)
    : value !== true;

/** A test of a value that the host picks, which may go either way. */
export const createUnknownTest = (name: string, left: JsValue, right: JsValue) =>
  createUnknown([left, right].map(getText).join(` ${name} `), "boolean");

export const askUnknown = (name: string, value: JsValue, holds: (value: unknown) => boolean) => {
  const test = createUnknownTest(name, value, undefined);
  return test instanceof Symbolic && isOpaque(value)
    ? new Symbolic("boolean", test.value, test.key, false, [ask(value.key, holds)])
    : test;
};

/** What === gives two booleans that the same test or a literal decides. */
export const getBooleanEquality = (left: JsValue, right: JsValue): JsValue => {
  if (typeof left === "boolean") return left ? right : negate(right);
  if (typeof right === "boolean") return right ? left : negate(left);
  return left instanceof Symbolic &&
    right instanceof Symbolic &&
    left.type === "boolean" &&
    left.key === right.key
    ? left.isNegated === right.isNegated
    : undefined;
};

const createEquality = (left: Value, right: Value) =>
  createTest(relate(EQUAL, left, right), [left.text, right.text].sort().join(" = "), {
    isNegated: false,
  });

/** Whether a value is truthy, as a boolean that may depend on the state. */
export const getTruth = (value: JsValue): JsValue => {
  if (value instanceof JsObject) return true;
  if (isUnknown(value)) {
    return value instanceof Symbolic && value.type === "boolean"
      ? value
      : createUnknownTest("is true", value, undefined);
  }
  if (value instanceof Quotient) return negate(createEquality(value.dividend, ZERO));
  if (!(value instanceof Symbolic)) return Boolean(value);
  if (value.type === "boolean") return value;
  if (value.type === "opaque") return askUnknown("is true", value, Boolean);
  return negate(createEquality(value.value, value.type === "number" ? ZERO : simple('""')));
};

/** What === gives two values of which one depends on the state. */
export const getEquality = (left: JsValue, right: JsValue, node: ts.Node): JsValue => {
  if (left instanceof Symbolic && right instanceof Symbolic) {
    const first = getOffset(left.value);
    const second = getOffset(right.value);
    return first.base === second.base
      ? first.offset === second.offset
      : createEquality(left.value, right.value);
  }
  const symbolic = left instanceof Symbolic ? left : right;
  const other = left instanceof Symbolic ? right : left;
  if (!(symbolic instanceof Symbolic) || other instanceof Quotient) {
    throw new TlaUnknownValueError(
      "tla-ts can't prove a comparison with a quotient: round it with Math.trunc or Math.floor",
      node,
    );
  }
  if (typeof other === "boolean") return other ? symbolic : negate(symbolic);
  if (typeof other === "string") {
    return createEquality(symbolic.value, simple(formatProofString(other, node)));
  }
  const integer = getIntegerTerm(other);
  return integer !== undefined && createEquality(symbolic.value, integer);
};

const isPowerOfTwo = (value: bigint) => (value & (value - 1n)) === 0n;

const getDivisor = (value: JsValue) =>
  value instanceof Quotient && !isUnknown(value) && typeof value.divisor === "bigint"
    ? value.divisor
    : undefined;

const multiply = (value: JsValue, factor: bigint): JsValue => {
  if (value instanceof Quotient) {
    return value.divisor === factor
      ? createNumber(value.dividend)
      : createNumber(
          getBinary(TIMES, value.dividend, getNumber(factor / getPresent(getDivisor(value)))),
        );
  }
  if (typeof value === "number") {
    const product = value * Number(factor);
    return Number.isSafeInteger(product) ? product + 0 : undefined;
  }
  return value instanceof Symbolic && value.type === "number"
    ? createNumber(getBinary(TIMES, value.value, getNumber(factor)))
    : undefined;
};

/** Multiplies two numbers by what makes both integers, where one is a division by a power of two and so exact. */
export const scaleUp = (left: JsValue, right: JsValue): readonly [JsValue, JsValue] | undefined => {
  let factor = 1n;
  for (const value of [left, right]) {
    if (!(value instanceof Quotient)) continue;
    const divisor = getDivisor(value);
    if (divisor === undefined || !isPowerOfTwo(divisor)) return undefined;
    if (divisor > factor) factor = divisor;
  }
  if (factor === 1n) return undefined;
  const first = multiply(left, factor);
  const second = multiply(right, factor);
  return first === undefined || second === undefined ? undefined : [first, second];
};

const toNumber = (value: JsValue, node: ts.Node): JsValue => {
  if (!(value instanceof Symbolic) || value.type === "number") {
    return isPrimitive(value) && typeof value !== "number" ? Number(value) : value;
  }
  if (value.type === "opaque") {
    throw new TlaUnknownValueError(
      `tla-ts can't prove arithmetic on ${getOpaqueName(value)}, whose type says nothing about it`,
      node,
    );
  }
  if (value.type === "string") {
    throw new TlaUnknownValueError("tla-ts can't prove a string's conversion to a number", node);
  }
  return createNumber(getConditional(value.value, ONE, ZERO));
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
    throw new TlaUnknownValueError(
      `tla-ts can't prove ${operator} of a number that may not be an integer`,
      node,
    );
  }
  if (operator === "/" || operator === "%") {
    if (typeof right !== "number") {
      throw new TlaUnknownValueError(
        `tla-ts can't prove ${operator} by a number that the state or a parameter gives`,
        node,
      );
    }
    if (!Number.isInteger(right) || right === 0) {
      throw new TlaUnknownValueError(`tla-ts can't prove a division by ${right}`, node);
    }
    const divisor = BigInt(Math.abs(right));
    return operator === "%"
      ? createNumber(getApplication("Remainder", [leftTerm, getNumber(divisor)]))
      : new Quotient(right > 0 ? leftTerm : getBinary(MINUS, ZERO, leftTerm), divisor);
  }
  return createNumber(getBinary(ARITHMETIC[operator], leftTerm, rightTerm));
};

/** Whether a formula of integers can hold a number. */
export const isFormulaNumber = (value: JsValue) =>
  value instanceof Symbolic ||
  (isPrimitive(value) &&
    (Number.isNaN(Number(value)) ||
      (Number.isInteger(Number(value)) && !isNegativeZero(Number(value)))));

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
    throw new TlaUnknownValueError(
      `tla-ts can't prove ${relation} of a number that may not be an integer`,
      node,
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
  return createTest(
    relate(RELATIONS[relation], leftTerm, rightTerm),
    `${low.text} < ${high.text}`,
    { isNegated: isReflexive },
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
    throw new TlaUnknownValueError(
      "tla-ts can't prove a division by a number that the state or a parameter gives",
      node,
    );
  }
  return createNumber(
    getApplication(DIVISIONS[rounding], [value.dividend, getNumber(value.divisor)]),
  );
};
