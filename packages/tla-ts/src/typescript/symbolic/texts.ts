import { getNumber, type Value } from "../proof-values";
import { isPrimitive, Symbolic, type JsValue, type TextPart } from "./values";

interface IntegerPair {
  left: Value;
  right: Value;
}

interface TextComparison {
  isAlike: boolean;
  equal: readonly IntegerPair[];
}

const UNLIKE: TextComparison = { isAlike: false, equal: [] };

const INTEGER = /^(?:0|-?[1-9]\d*)$/;

export const createInteger = (value: Value): JsValue =>
  typeof value.constant === "bigint" ? Number(value.constant) : new Symbolic("number", value);

export const joinTextParts = (left: readonly TextPart[], right: readonly TextPart[]) => {
  const last = left.at(-1);
  const first = right[0];
  return typeof last === "string" && typeof first === "string"
    ? [...left.slice(0, -1), last + first, ...right.slice(1)]
    : [...left, ...right];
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

const endsInteger = (next: TextPart | undefined) =>
  next === undefined || (typeof next === "string" && !/^\d/.test(next));

/** Compares two texts, or gives undefined where the digits of an integer may end in more than one place. */
export const comparePartedTexts = (left: JsValue, right: JsValue): TextComparison | undefined => {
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
      if (!endsInteger(lefts.at(-1)) || !endsInteger(rights.at(-1))) return undefined;
      equal.push({ left: first, right: second });
      continue;
    }
    const [text, integer] = typeof first === "string" ? [first, second] : [second, first];
    const [texts, integers] = typeof first === "string" ? [lefts, rights] : [rights, lefts];
    if (typeof text !== "string" || typeof integer === "string") return undefined;
    const digits = /^-?\d*/.exec(text)?.[0] ?? "";
    if (digits.length === text.length && texts.length > 0) return undefined;
    if (!endsInteger(integers.at(-1)) || /^-?\d(?:\.\d+)?e\+/.test(text)) return undefined;
    if (!INTEGER.test(digits) || String(Number(digits)) !== digits) return UNLIKE;
    equal.push({ left: integer, right: getNumber(BigInt(digits)) });
    if (digits.length < text.length) texts.push(text.slice(digits.length));
  }
  return lefts.length === 0 && rights.length === 0 ? { isAlike: true, equal } : UNLIKE;
};
