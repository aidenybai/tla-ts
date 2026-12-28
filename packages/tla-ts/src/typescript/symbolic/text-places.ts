import { getRelation, MOST_DIGITS } from "./arithmetic";
import type { Heap } from "./heap";
import { createInteger, getDigit } from "./texts";
import type { JsValue, TextPart } from "./values";

/** Thrown where a result depends on which digits an integer has. */
export class UnknownMatch extends Error {}

export const DIGITS = "0123456789";

/** A place in a text: before a character, or after some digits of an integer. */
export interface Place {
  part: number;
  offset: number;
  /** How many digits of the integer come after a place between two of them. */
  after?: number;
}

/** The offset of a place between two digits of an integer. */
export const MIDDLE = -1;

/** The places of a text whose integers are all positive. */
export type TextPlaces = ReturnType<typeof createTextPlaces>;

export const createTextPlaces = (heap: Heap, parts: readonly TextPart[]) => {
  const hasDigitAfter = (part: Exclude<TextPart, string>, count: number) =>
    count < (part.width ?? 1) ||
    (part.width === undefined &&
      count < MOST_DIGITS &&
      heap.test(getRelation(">=", createInteger(part), 10 ** count, heap.node)));

  const countDigitsOf = (part: Exclude<TextPart, string>) => {
    let count = 1;
    while (hasDigitAfter(part, count)) count++;
    return count;
  };

  const cut = (part: Exclude<TextPart, string>, from: number, until: number | undefined) => {
    if (from === 0 && until === undefined) return part;
    const count = countDigitsOf(part);
    const end = until ?? count;
    if (from === 0 && end === count) return part;
    const integer = part.digits?.integer ?? part;
    const start = part.digits?.from ?? 0;
    const piece = heap.cutDigits({ integer, from: start + from, to: start + end });
    if (piece === undefined) throw new UnknownMatch();
    return piece;
  };

  const locate = (place: Place): Place => {
    const part = parts[place.part];
    if (place.offset !== MIDDLE || typeof part !== "object") return place;
    if (place.after === undefined) throw new UnknownMatch();
    return { part: place.part, offset: countDigitsOf(part) - place.after };
  };

  const skipText = (place: Place): Place => {
    const part = parts[place.part];
    return typeof part === "string" && place.offset === part.length
      ? { part: place.part + 1, offset: 0 }
      : place;
  };

  const settle = (place: Place): Place => {
    const part = parts[place.part];
    if (part === undefined || place.offset === MIDDLE) return place;
    const isInside =
      typeof part === "string" ? place.offset < part.length : hasDigitAfter(part, place.offset);
    return isInside ? place : { part: place.part + 1, offset: 0 };
  };

  const start: Place = { part: 0, offset: 0 };
  const end: Place = { part: parts.length, offset: 0 };

  const slice = (from: Place, until: Place): JsValue => {
    const first = locate(settle(from));
    const last = locate(settle(until));
    if (first.part === last.part && first.offset >= last.offset) return "";
    let text: JsValue = "";
    for (let index = first.part; index <= last.part && index < parts.length; index++) {
      const part = parts[index];
      const offset = index === first.part ? first.offset : 0;
      if (typeof part === "string") {
        const kept = part.slice(offset, index === last.part ? last.offset : undefined);
        text = heap.joinTexts(text, kept);
        continue;
      }
      if (index === last.part && last.offset === 0) continue;
      const piece = cut(part, offset, index === last.part ? last.offset : undefined);
      text = heap.joinTexts(text, createInteger(piece));
    }
    return text;
  };

  const getPlace = (count: number): Place => {
    let left = count;
    for (const [index, part] of parts.entries()) {
      if (typeof part === "string") {
        if (left <= part.length) return { part: index, offset: left };
        left -= part.length;
        continue;
      }
      let digits = 0;
      while (digits < left && hasDigitAfter(part, digits)) digits++;
      if (digits === left) return { part: index, offset: left };
      left -= digits;
    }
    return end;
  };

  const getPlaceFromEnd = (count: number): Place => {
    let left = count;
    for (let index = parts.length - 1; index >= 0; index--) {
      if (left === 0) return { part: index + 1, offset: 0 };
      const part = parts[index];
      if (typeof part === "string") {
        if (left <= part.length) return { part: index, offset: part.length - left };
        left -= part.length;
        continue;
      }
      let digits = 0;
      while (digits < left && hasDigitAfter(part, digits)) digits++;
      if (digits === left && hasDigitAfter(part, digits)) {
        return { part: index, offset: MIDDLE, after: digits };
      }
      left -= digits;
    }
    return start;
  };

  const countUntil = (limit: number) => {
    let count = 0;
    for (const part of parts) {
      if (typeof part === "string") count += part.length;
      else {
        for (let digits = 0; count < limit && hasDigitAfter(part, digits); digits++) count++;
      }
      if (count >= limit) return limit;
    }
    return count;
  };

  const countBefore = (place: Place) => {
    if (place.offset === MIDDLE) throw new UnknownMatch();
    let count = place.offset;
    for (const part of parts.slice(0, place.part)) {
      if (typeof part === "string") count += part.length;
      else {
        for (let digits = 0; hasDigitAfter(part, digits); digits++) count++;
      }
    }
    return count;
  };

  const readCharacter = (index: number): JsValue => {
    const place = settle(getPlace(index));
    const part = parts[place.part];
    if (part === undefined) return "";
    if (typeof part === "string") return part[place.offset];
    if (part.width === 1) return heap.joinTexts("", createInteger(part));
    const offset = place.offset;
    const known = part.digits
      ? heap.cutDigits({
          integer: part.digits.integer,
          from: part.digits.from + offset,
          to: part.digits.from + offset + 1,
        })
      : part.width === undefined
        ? undefined
        : heap.cutDigits({ integer: part, from: offset, to: offset + 1 });
    if (known !== undefined) return heap.joinTexts("", createInteger(known));
    if (part.width !== undefined) throw new UnknownMatch();
    const digit = getDigit(part, place.offset, heap.getLimits(part));
    const low = place.offset === 0 ? 1n : 0n;
    for (const term of [digit.text, `(${digit.text})`]) {
      heap.setBounds(term, { term, low, high: 9n });
    }
    return heap.joinTexts("", createInteger(digit));
  };

  const testDigit = (place: Place, accepts: (digit: string) => boolean) => {
    const part = parts[place.part];
    if (typeof part !== "object" || place.offset === MIDDLE) throw new UnknownMatch();
    const digit = createInteger(cut(part, place.offset, place.offset + 1));
    const isAtLeast = (least: number) => heap.test(getRelation(">=", digit, least, heap.node));
    let isAccepted = false;
    for (let value = 0; value <= DIGITS.length; value++) {
      const isNextAccepted = value < DIGITS.length && accepts(DIGITS[value]);
      if (isNextAccepted === isAccepted) continue;
      if (value === DIGITS.length || !isAtLeast(value)) return isAccepted;
      isAccepted = isNextAccepted;
    }
    return isAccepted;
  };

  return {
    countBefore,
    testDigit,
    hasDigitAfter,
    readCharacter,
    parts,
    start,
    end,
    settle,
    skipText,
    slice,
    getPlace,
    getPlaceFromEnd,
    countUntil,
  };
};
