import { getPresent } from "../../get-present";
import { isSame, type Symbolic } from "./values";

export const UNKNOWN_TEXT = "text that depends on the state";

export const FILLED_TEXT = 'STRING \\ {""}';

export type TextPart = string | Symbolic;

export type Side = "start" | "end";

const dropPart = (parts: readonly TextPart[], size: number, side: Side) => {
  const part = parts.at(side === "end" ? -1 : 0);
  const others = side === "end" ? parts.slice(0, -1) : parts.slice(1);
  if (typeof part !== "string" || part.length === size) return others;
  return side === "end" ? [...others, part.slice(0, -size)] : [part.slice(size), ...others];
};

export const dropShared = (left: readonly TextPart[], right: readonly TextPart[], side: Side) => {
  let first = left;
  let second = right;
  while (first.length > 0 && second.length > 0) {
    const one = getPresent(first.at(side === "end" ? -1 : 0));
    const other = getPresent(second.at(side === "end" ? -1 : 0));
    const isLiteral = typeof one === "string" && typeof other === "string";
    if (!isLiteral && !isSame(one, other)) break;
    const size = isLiteral ? Math.min(one.length, other.length) : 0;
    if (
      isLiteral &&
      (side === "end"
        ? one.slice(-size) !== other.slice(-size)
        : one.slice(0, size) !== other.slice(0, size))
    ) {
      return undefined;
    }
    first = dropPart(first, size, side);
    second = dropPart(second, size, side);
  }
  return { first, second };
};

/** What is left of two texts without their shared start and end, or undefined where they must differ. */
export const dropSharedEnds = (left: readonly TextPart[], right: readonly TextPart[]) => {
  const ends = dropShared(left, right, "start");
  return ends && dropShared(ends.first, ends.second, "end");
};

/** Whether a text comes before another by what both start with, or undefined where that doesn't tell. */
export const isStartBelow = (left: readonly TextPart[], right: readonly TextPart[]) => {
  let first = left;
  let second = right;
  while (first.length > 0 && second.length > 0) {
    const one = first[0];
    const other = second[0];
    const isLiteral = typeof one === "string" && typeof other === "string";
    if (!isLiteral && !isSame(one, other)) return undefined;
    const size = isLiteral ? Math.min(one.length, other.length) : 0;
    if (isLiteral && one.slice(0, size) !== other.slice(0, size)) return one < other;
    first = dropPart(first, size, "start");
    second = dropPart(second, size, "start");
  }
  if (second.length === 0) return false;
  return second.some((part) => typeof part === "string") ? true : undefined;
};

/** Whether a text with one part more than a text is longer than it. */
export const isPartOf = (one: readonly TextPart[], all: readonly TextPart[]) =>
  one.length === 1 &&
  all.some((part) => typeof part === "string") &&
  all.some((part) => isSame(part, one[0]));

const findQuote = (text: string) => {
  for (let index = 0; index < text.length; index++) {
    if (text[index] === '"') return index;
    if (text[index] === "\\") index++;
  }
  return -1;
};

/** Whether two texts differ because the first starts with text of a JSON string, which has no quote without a backslash. */
export const isQuotedApart = (quoted: readonly TextPart[], other: readonly TextPart[]) => {
  const literal = other[0];
  const end = typeof literal === "string" ? findQuote(literal) : -1;
  if (typeof literal !== "string" || end < 0) return false;
  const after = quoted.slice(1);
  const middles = dropSharedEnds(after, [literal.slice(end), ...other.slice(1)]);
  return middles === undefined || (after.length === 0 && middles.second.length > 0);
};

export const mergeParts = (all: readonly TextPart[]) => {
  const parts: TextPart[] = [];
  for (const part of all) {
    const last = parts.at(-1);
    if (typeof part === "string" && typeof last === "string") parts[parts.length - 1] = last + part;
    else parts.push(part);
  }
  return parts;
};
