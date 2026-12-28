import type ts from "@typescript/typescript6";
import { getPresent } from "../../get-present";
import type { Digits, Value } from "../proof-values";
import { getArithmetic, getOffset, getRelation, MOST_DIGITS, negate } from "./arithmetic";
import { getPowerOfTen } from "./limits";
import {
  createDigits,
  createInteger,
  getKnownLength,
  getOpposite,
  joinTextParts,
  UNLIKE,
  type TextComparison,
} from "./texts";
import {
  getIntegerTerm,
  Symbolic,
  type JsValue,
  type Limits,
  type Range,
  type TextPart,
} from "./values";

type Parts = readonly TextPart[];

interface Knowledge {
  getNode: () => ts.Node;
  test: (value: JsValue) => boolean;
  isKnown: (test: JsValue) => boolean;
  equals: (left: JsValue, right: JsValue) => JsValue;
  getLimits: (integer: Value) => Limits;
  setBounds: (term: string, range: Range) => void;
  compareParts: (left: Parts, right: Parts) => TextComparison | undefined;
}

export type TextDigits = ReturnType<typeof createTextDigits>;

export const createTextDigits = (knowledge: Knowledge) => {
  const isAtLeast = (integer: Value, least: number) =>
    getRelation(">=", createInteger(integer), least, knowledge.getNode());

  const limitTerm = (integer: Value, low: bigint, high?: bigint) => {
    const sum = getOffset(integer);
    const limits = {
      low: low - sum.offset,
      high: high === undefined ? undefined : high - sum.offset,
    };
    for (const term of [sum.base, `(${sum.base})`]) {
      knowledge.setBounds(term, { term, ...limits });
    }
  };

  const getDigitCount = (integer: Value) =>
    integer.width ?? getKnownLength(knowledge.getLimits(integer));

  const liftDigits = (digits: Digits): Digits => {
    const quotient = digits.integer.quotient;
    if (!quotient?.isPositive || getPowerOfTen(quotient.divisor) !== quotient.divisor)
      return digits;
    const length = getDigitCount(digits.integer);
    const cut = String(quotient.divisor).length - 1;
    return length !== undefined && getDigitCount(quotient.dividend) === length + cut
      ? liftDigits({ ...digits, integer: quotient.dividend })
      : digits;
  };

  const getDigits = (part: TextPart | undefined) =>
    typeof part === "object" && part.digits ? liftDigits(part.digits) : undefined;

  const cutDigits = (written: Digits): Value | undefined => {
    const digits = liftDigits(written);
    const length = getDigitCount(digits.integer);
    if (length === undefined || digits.to > length) return undefined;
    if (length === MOST_DIGITS && digits.integer.width === undefined) {
      limitTerm(digits.integer, 10n ** BigInt(length - 1), 10n ** BigInt(length) - 1n);
    }
    const cut = createDigits(digits, length);
    if (cut.digits !== digits) return cut;
    const isZeroAt = (from: number) =>
      knowledge.equals(
        createInteger(createDigits({ integer: digits.integer, from, to: from + 1 }, length)),
        0,
      );
    let start = digits.from;
    while (start < digits.to && knowledge.isKnown(isZeroAt(start))) start++;
    const most = 10n ** BigInt(digits.to - start);
    const isFull = start < digits.to && knowledge.isKnown(negate(isZeroAt(start)));
    limitTerm(cut, isFull ? most / 10n : 0n, most - 1n);
    return cut;
  };

  const joinLetters = (parts: Parts, least: number): Parts => {
    const joined: TextPart[] = [];
    for (const part of parts) {
      const integer = joined.at(-1);
      const letters = typeof part === "string" ? (/^\d*/.exec(part)?.[0] ?? "") : "";
      if (
        typeof part !== "string" ||
        letters === "" ||
        typeof integer !== "object" ||
        integer.width !== undefined ||
        !knowledge.isKnown(isAtLeast(integer, least))
      ) {
        joined.push(part);
        continue;
      }
      const shifted = getArithmetic(
        "*",
        createInteger(integer),
        10 ** letters.length,
        knowledge.getNode(),
      );
      const sum = getArithmetic("+", shifted, Number(letters), knowledge.getNode());
      joined[joined.length - 1] = getPresent(getIntegerTerm(sum));
      if (letters !== part) joined.push(part.slice(letters.length));
    }
    return joined;
  };

  const comparePadded = (padded: Parts, integer: Parts) => {
    const first = padded[0];
    if (typeof first !== "object" || first.width === undefined || first.width === 1) {
      return undefined;
    }
    if (integer.length !== 1 || typeof integer[0] !== "object" || integer[0].width !== undefined) {
      return undefined;
    }
    return knowledge.test(isAtLeast(first, 10 ** (first.width - 1)))
      ? knowledge.compareParts(
          [{ ...first, width: undefined, digits: undefined }, ...padded.slice(1)],
          integer,
        )
      : UNLIKE;
  };

  const padIntegers = (parts: Parts) => {
    const padded: TextPart[] = [];
    for (const part of parts) {
      const length =
        typeof part === "object" && part.width === undefined ? getDigitCount(part) : undefined;
      if (typeof part !== "object" || length === undefined) {
        padded.push(part);
        continue;
      }
      const before = padded.at(-1);
      const zeros = typeof before === "string" ? (/0+$/.exec(before)?.[0].length ?? 0) : 0;
      if (typeof before === "string" && zeros > 0) {
        padded.pop();
        if (zeros < before.length) padded.push(before.slice(0, -zeros));
      }
      padded.push({ ...part, width: zeros + length });
    }
    return padded;
  };

  const compare = (left: Parts, right: Parts) =>
    knowledge.compareParts(left, right) ??
    knowledge.compareParts(joinLetters(left, 1), joinLetters(right, 1)) ??
    comparePadded(left, right) ??
    comparePadded(right, left) ??
    knowledge.compareParts(padIntegers(left), padIntegers(right));

  const joinZeros = (joined: Parts, next: string): Parts => {
    const digits = getDigits(joined.at(-1));
    if (digits === undefined || next[0] !== "0") return [...joined, next];
    const integer = digits.integer;
    const zeros = /^0+/.exec(next)?.[0].length ?? 0;
    const most = (getDigitCount(integer) ?? 0) - digits.to;
    for (let taken = Math.min(zeros, most); taken > 0; taken--) {
      const end = digits.to + taken;
      const cut = cutDigits({ integer, from: digits.to, to: end });
      if (cut === undefined) continue;
      if (!knowledge.isKnown(knowledge.equals(createInteger(cut), 0))) continue;
      const grown = cutDigits({ integer, from: digits.from, to: end });
      if (grown === undefined) continue;
      return [...joined.slice(0, -1), grown, ...(taken === next.length ? [] : [next.slice(taken)])];
    }
    return [...joined, next];
  };

  const padInteger = (before: Parts, part: Value) => {
    if (part.width !== undefined) return undefined;
    const length = getKnownLength(knowledge.getLimits(part));
    if (length === undefined) return undefined;
    const last = before.at(-1);
    const isAfterZeros = typeof last === "string" && /^0+$/.test(last);
    const place = before.length - (isAfterZeros ? 2 : 1);
    if (typeof before[place] !== "object") return undefined;
    return {
      before: before.slice(0, place + 1),
      padded: { ...part, width: length + (isAfterZeros ? last.length : 0) },
    };
  };

  const joinInteger = (joined: Parts, next: Value): Parts => {
    const padding = padInteger(joined, next);
    const before = padding?.before ?? joined;
    const part = padding?.padded ?? next;
    const previous = before.at(-1);
    if (typeof previous !== "object" || part.width === undefined) return [...joined, next];
    const first = getDigits(previous);
    const second = getDigits(part);
    const merged =
      first &&
      second &&
      first.integer.text === second.integer.text &&
      first.to === second.from &&
      part.width === second.to - second.from
        ? cutDigits({ integer: first.integer, from: first.from, to: second.to })
        : undefined;
    if (merged !== undefined) return [...before.slice(0, -1), merged];
    if (previous.width !== undefined || !knowledge.isKnown(isAtLeast(previous, 1))) {
      return [...joined, next];
    }
    const shifted = getArithmetic(
      "*",
      createInteger(previous),
      10 ** part.width,
      knowledge.getNode(),
    );
    const sum = getArithmetic("+", shifted, createInteger(part), knowledge.getNode());
    if (!(sum instanceof Symbolic)) return [...joined, next];
    const size = 10n ** BigInt(part.width);
    const high = knowledge.getLimits(previous).high;
    limitTerm(sum.value, size, high === undefined ? undefined : (high + 1n) * size - 1n);
    return [...before.slice(0, -1), sum.value];
  };

  const readSigns = (written: Parts) => {
    let parts: Parts = [];
    for (const part of written) {
      if (typeof part === "string" || part.width !== undefined) {
        parts = joinTextParts(parts, [part]);
        continue;
      }
      const integer = createInteger(part);
      if (knowledge.test(knowledge.equals(integer, 0))) parts = joinTextParts(parts, ["0"]);
      else if (knowledge.test(getRelation("<", integer, 0, knowledge.getNode()))) {
        parts = [...joinTextParts(parts, ["-"]), getOpposite(part)];
      } else parts = joinTextParts(parts, [part]);
    }
    return parts;
  };

  const joinDigits = (parts: Parts) => {
    let joined: Parts = [];
    for (const part of parts) {
      joined = typeof part === "string" ? joinZeros(joined, part) : joinInteger(joined, part);
    }
    return joined;
  };

  return { compare, cutDigits, joinDigits, joinLetters, limitTerm, readSigns };
};
