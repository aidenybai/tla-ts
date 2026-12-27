import { getRelation, MOST_DIGITS } from "./arithmetic";
import type { Heap } from "./heap";
import { createInteger } from "./texts";
import type { JsValue, TextPart } from "./values";

/** Thrown where a result depends on which digits an integer has. */
export class UnknownMatch extends Error {}

export const DIGITS = "0123456789";

/** A place in a text: before a character, or after some digits of an integer. */
export interface Place {
  part: number;
  offset: number;
}

/** The offset of a place between two digits of an integer. */
export const MIDDLE = -1;

/** The places of a text whose integers are all positive. */
export type TextPlaces = ReturnType<typeof createTextPlaces>;

export const createTextPlaces = (heap: Heap, parts: readonly TextPart[]) => {
  const hasDigitAfter = (part: Exclude<TextPart, string>, count: number) =>
    count === 0 ||
    (count < MOST_DIGITS &&
      heap.test(getRelation(">=", createInteger(part), 10 ** count, heap.node)));

  /** Moves a place at the end of some characters to what follows them. */
  const skipText = (place: Place): Place => {
    const part = parts[place.part];
    return typeof part === "string" && place.offset === part.length
      ? { part: place.part + 1, offset: 0 }
      : place;
  };

  /** Moves a place at the end of a part to the next one. */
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
    const first = settle(from);
    const last = settle(until);
    if (first.part === last.part && first.offset === last.offset && first.offset !== MIDDLE) {
      return "";
    }
    let text: JsValue = "";
    for (let index = first.part; index <= last.part && index < parts.length; index++) {
      const part = parts[index];
      const offset = index === first.part ? first.offset : 0;
      if (typeof part === "string") {
        const kept = part.slice(offset, index === last.part ? last.offset : undefined);
        text = heap.joinTexts(text, kept);
        continue;
      }
      if (offset !== 0 || (index === last.part && last.offset !== 0)) throw new UnknownMatch();
      if (index < last.part) text = heap.joinTexts(text, createInteger(part));
    }
    return text;
  };

  /** The place after a number of characters, or the end of a shorter text. */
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

  /** The place before a number of characters at the end, or the start of a shorter text. */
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
      if (digits === left && hasDigitAfter(part, digits)) return { part: index, offset: MIDDLE };
      left -= digits;
    }
    return start;
  };

  /** The length of the text, or a limit that it reaches. */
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

  return { parts, start, end, settle, skipText, slice, getPlace, getPlaceFromEnd, countUntil };
};
