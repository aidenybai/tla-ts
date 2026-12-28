import { getPresent } from "../../get-present";
import {
  getBinary,
  getConditional,
  getNumber,
  LESS,
  type Digits,
  type Value,
} from "../proof-values";
import { divideDown, MOST_DIGITS, subtractFrom, takeRemainder } from "./arithmetic";
import { isPrimitive, Symbolic, type JsValue, type TextPart, type Limits } from "./values";

interface IntegerPair {
  left: Value;
  right: Value;
}

export interface TextComparison {
  isAlike: boolean;
  equal: readonly IntegerPair[];
}

interface CompareOptions {
  /** Whether every integer of the texts is known not to be negative. */
  isUnsigned?: boolean;
}

export const UNLIKE: TextComparison = { isAlike: false, equal: [] };

const INTEGER = /^(?:0|-?[1-9]\d*)$/;

export const createInteger = (value: Value): JsValue =>
  typeof value.constant === "bigint" ? Number(value.constant) : new Symbolic("number", value);

/** What is left of a negative integer without its sign. */
export const getOpposite = (integer: Value): Value => ({
  ...subtractFrom(0n, integer),
  opposite: integer,
});

export const joinTextParts = (
  left: readonly TextPart[],
  right: readonly TextPart[],
): readonly TextPart[] => {
  const last = left.at(-1);
  const first = right[0];
  if (typeof last === "object" && last.tenfold && typeof first === "string" && first[0] === "0") {
    const rest = first.slice(1);
    return joinTextParts(
      [...left.slice(0, -1), last.tenfold],
      rest === "" ? right.slice(1) : [rest, ...right.slice(1)],
    );
  }
  if (
    typeof last === "string" &&
    typeof first === "object" &&
    first.opposite &&
    last.endsWith("-")
  ) {
    const before = last.slice(0, -1);
    const rest = [first.opposite, ...right.slice(1)];
    return [...left.slice(0, -1), ...(before === "" ? rest : [before, ...rest])];
  }
  return typeof last === "string" && typeof first === "string"
    ? [...left.slice(0, -1), last + first, ...right.slice(1)]
    : [...left, ...right];
};

/** How many digits a positive integer has. */
export const countDigits = (integer: Value, limits: Limits) =>
  Array.from({ length: MOST_DIGITS - 1 }, (_value, index) => MOST_DIGITS - 1 - index).reduce(
    (count, digits) => {
      const least = 10n ** BigInt(digits);
      if (limits.low !== undefined && limits.low >= least) return count;
      const known = getNumber(BigInt(digits));
      return limits.high !== undefined && limits.high < least
        ? known
        : getConditional(getBinary(LESS, integer, getNumber(least)), known, count);
    },
    getNumber(BigInt(MOST_DIGITS)),
  );

/** The digit after some others of a positive integer that has it. */
export const getDigit = (integer: Value, position: number, limits: Limits): Value => {
  const digit = Array.from(
    { length: MOST_DIGITS - position },
    (_value, index) => MOST_DIGITS - 1 - position - index,
  ).reduce<Value | undefined>((others, after) => {
    const least = 10n ** BigInt(position + after + 1);
    if (others !== undefined && limits.low !== undefined && limits.low >= least) return others;
    const value = createDigits({ integer, from: position, to: position + 1 }, position + after + 1);
    return others === undefined || (limits.high !== undefined && limits.high < least)
      ? value
      : getConditional(getBinary(LESS, integer, getNumber(least)), value, others);
  }, undefined);
  return {
    ...getPresent(digit),
    width: 1,
    digits: { integer, from: position, to: position + 1 },
  };
};

/** How many digits an integer has, where its limits tell. */
export const getKnownLength = (limits: Limits) => {
  if (limits.low === undefined || limits.low < 0n) return undefined;
  const length = String(limits.low).length;
  const most = limits.high === undefined ? MOST_DIGITS : String(limits.high).length;
  return most === length ? length : undefined;
};

/** Some digits of a positive integer that a text writes with a known number of them. */
export const createDigits = (digits: Digits, length: number): Value => {
  const size = digits.to - digits.from;
  if (size === length) return digits.integer;
  const start = divideDown({
    dividend: digits.integer,
    divisor: 10n ** BigInt(length - digits.to),
    isPositive: true,
  });
  if (digits.from > 0) {
    const divisor = 10n ** BigInt(size);
    const remainder = takeRemainder({ dividend: start, divisor, isPositive: true });
    return { ...remainder, width: size, digits };
  }
  const isInteger = size > 1 && digits.integer.width === undefined;
  return { ...start, width: isInteger ? undefined : size, digits };
};

/** The parts of the text of a value, when it is made of characters and whole integers only. */
export const getTextParts = (value: JsValue): readonly TextPart[] | undefined =>
  value instanceof Symbolic
    ? value.type === "number"
      ? [value.value]
      : value.parts
    : isPrimitive(value)
      ? value === ""
        ? []
        : [String(value)]
      : undefined;

/** Whether a value depends on the state and its text has no `$`, which starts a pattern in what replace writes. */
export const isPlainReplacement = (value: JsValue): value is Symbolic =>
  value instanceof Symbolic &&
  getTextParts(value)?.every((part) => typeof part !== "string" || !part.includes("$")) === true;

/** The parts of a text that depends on the state as JSON writes them. */
export const quoteTextParts = (value: JsValue): JsValue[] | undefined =>
  value instanceof Symbolic && value.parts !== undefined
    ? [
        '"',
        ...value.parts.map((part) =>
          typeof part === "string" ? JSON.stringify(part).slice(1, -1) : createInteger(part),
        ),
        '"',
      ]
    : undefined;

const isPadded = (integer: Value) => integer.width !== undefined && integer.width > 1;

const endsInteger = (next: TextPart | undefined) =>
  next === undefined || (typeof next === "string" && !/^\d/.test(next));

/** Compares two texts, or gives undefined where the digits of an integer may end in more than one place. */
export const comparePartedTexts = (
  left: JsValue,
  right: JsValue,
  options: CompareOptions = {},
): TextComparison | undefined => {
  if (!(left instanceof Symbolic && left.parts) && !(right instanceof Symbolic && right.parts)) {
    return undefined;
  }
  const lefts = [...(getTextParts(left) ?? [undefined])].reverse();
  const rights = [...(getTextParts(right) ?? [undefined])].reverse();
  const equal: IntegerPair[] = [];
  while (lefts.length > 0 && rights.length > 0) {
    const first = lefts.pop();
    const second = rights.pop();
    if (first === undefined || second === undefined) return undefined;
    if (typeof first === "string" && typeof second === "string") {
      const length = Math.min(first.length, second.length);
      if (first.slice(0, length) !== second.slice(0, length)) return UNLIKE;
      if (first.length > length) lefts.push(first.slice(length));
      if (second.length > length) rights.push(second.slice(length));
      continue;
    }
    if (typeof first !== "string" && typeof second !== "string") {
      if (first.width !== undefined && first.width === second.width) {
        equal.push({ left: first, right: second });
        continue;
      }
      if (isPadded(first) || isPadded(second)) return undefined;
      if (!endsInteger(lefts.at(-1)) || !endsInteger(rights.at(-1))) return undefined;
      equal.push({ left: first, right: second });
      continue;
    }
    const [text, integer] = typeof first === "string" ? [first, second] : [second, first];
    const [texts, integers] = typeof first === "string" ? [lefts, rights] : [rights, lefts];
    if (typeof text !== "string" || typeof integer === "string") return undefined;
    if (integer.width !== undefined) {
      const written = text.slice(0, integer.width);
      if (!/^\d+$/.test(written)) return UNLIKE;
      if (written.length < integer.width) return texts.length > 0 ? undefined : UNLIKE;
      equal.push({ left: integer, right: getNumber(BigInt(written)) });
      if (text.length > integer.width) texts.push(text.slice(integer.width));
      continue;
    }
    if (options.isUnsigned && !/^\d/.test(text)) return UNLIKE;
    const digits = /^-?\d*/.exec(text)?.[0] ?? "";
    if (digits.length === text.length && texts.length > 0) return undefined;
    if (!endsInteger(integers.at(-1)) || /^-?\d(?:\.\d+)?e\+/.test(text)) return undefined;
    if (!INTEGER.test(digits) || String(Number(digits)) !== digits) return UNLIKE;
    equal.push({ left: integer, right: getNumber(BigInt(digits)) });
    if (digits.length < text.length) texts.push(text.slice(digits.length));
  }
  return lefts.length === 0 && rights.length === 0 ? { isAlike: true, equal } : UNLIKE;
};
