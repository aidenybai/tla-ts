import { getPresent } from "../../get-present";
import { isSame, type Symbolic } from "./values";

export const UNKNOWN_TEXT = "text that depends on the state";

export const FILLED_TEXT = 'STRING \\ {""}';

export type TextPart = string | Symbolic;

type Side = "start" | "end";

const dropPart = (parts: readonly TextPart[], size: number, side: Side) => {
  const part = parts.at(side === "end" ? -1 : 0);
  const others = side === "end" ? parts.slice(0, -1) : parts.slice(1);
  if (typeof part !== "string" || part.length === size) return others;
  return side === "end" ? [...others, part.slice(0, -size)] : [part.slice(size), ...others];
};

const dropShared = (left: readonly TextPart[], right: readonly TextPart[], side: Side) => {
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

export const mergeParts = (all: readonly TextPart[]) => {
  const parts: TextPart[] = [];
  for (const part of all) {
    const last = parts.at(-1);
    if (typeof part === "string" && typeof last === "string") parts[parts.length - 1] = last + part;
    else parts.push(part);
  }
  return parts;
};
