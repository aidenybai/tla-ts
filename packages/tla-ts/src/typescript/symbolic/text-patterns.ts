import { DIGITS, MIDDLE, UnknownMatch, type Place, type TextPlaces } from "./text-places";
import { MOST_DIGITS } from "./arithmetic";
import type { JsValue } from "./values";

type Atom = (character: string) => boolean;

type Pattern =
  | { kind: "atom"; atom: Atom }
  | { kind: "start" | "end" }
  | { kind: "boundary"; isNegated: boolean }
  | { kind: "look"; isNegated: boolean; body: Pattern }
  | { kind: "group"; index: number; body: Pattern }
  | { kind: "sequence" | "choice"; bodies: readonly Pattern[] }
  | {
      kind: "repeat";
      body: Pattern;
      least: number;
      most: number;
      isGreedy: boolean;
      groups: readonly number[];
    };

interface ReadPattern {
  body: Pattern;
  names: readonly (string | undefined)[];
}

const readPattern = (pattern: RegExp): ReadPattern => {
  const source = pattern.source;
  const names: (string | undefined)[] = [undefined];
  const flags = pattern.flags.replace(/[dgmy]/g, "");
  let index = 0;

  const createAtom = (text: string): Pattern => {
    const tested = new RegExp(`^(?:${text})$`, flags);
    return { kind: "atom", atom: (character) => tested.test(character) };
  };

  const take = (expression: RegExp) => {
    const sticky = new RegExp(expression.source, "y");
    sticky.lastIndex = index;
    const found = sticky.exec(source);
    if (found !== null) index = sticky.lastIndex;
    return found;
  };

  if (pattern.unicodeSets || (pattern.unicode && /[^\0-\x7f]/.test(source)))
    throw new UnknownMatch();

  const readChoice = (): Pattern => {
    const bodies = [readSequence()];
    while (take(/\|/) !== null) bodies.push(readSequence());
    return bodies.length === 1 ? bodies[0] : { kind: "choice", bodies };
  };

  const readGroup = (body: () => Pattern) => {
    const read = body();
    if (take(/\)/) === null) throw new UnknownMatch();
    return read;
  };

  const readTerm = (): Pattern => {
    if (take(/\^/) !== null) return { kind: "start" };
    if (take(/\$/) !== null) return { kind: "end" };
    const boundary = take(/\\([bB])/);
    if (boundary !== null) return { kind: "boundary", isNegated: boundary[1] === "B" };
    const look = take(/\(\?([=!])/);
    if (look !== null) {
      return { kind: "look", isNegated: look[1] === "!", body: readGroup(readChoice) };
    }
    if (take(/\(\?:/) !== null) return readGroup(readChoice);
    const group = take(/\((?:\?<([^=!>][^>]*)>|(?!\?))/);
    if (group !== null) {
      const position = names.push(group[1]) - 1;
      return { kind: "group", index: position, body: readGroup(readChoice) };
    }
    const atom = take(
      /\[(?:[^\]\\]|\\[^])*\]|\\(?:x[\da-fA-F]{2}|u[\da-fA-F]{4}|u\{[\da-fA-F]+\}|c[a-zA-Z]|[pP]\{[^}]*\}|0(?!\d)|[^\dkxucpP])|[^\\()[*+?|]/,
    );
    if (atom === null) throw new UnknownMatch();
    return createAtom(atom[0] === "{" ? "\\{" : atom[0] === "}" ? "\\}" : atom[0]);
  };

  const readSequence = (): Pattern => {
    const bodies: Pattern[] = [];
    while (index < source.length && source[index] !== "|" && source[index] !== ")") {
      const first = names.length;
      const body = readTerm();
      const repeat = take(/(?:([*+?])|\{(\d+)(?:(,)(\d*))?\})(\??)/);
      if (repeat === null) {
        bodies.push(body);
        continue;
      }
      const least = repeat[1] === undefined ? Number(repeat[2]) : repeat[1] === "+" ? 1 : 0;
      const most =
        repeat[1] === undefined
          ? repeat[3] === undefined
            ? least
            : repeat[4] === ""
              ? Infinity
              : Number(repeat[4])
          : repeat[1] === "?"
            ? 1
            : Infinity;
      bodies.push({
        kind: "repeat",
        body,
        least,
        most,
        isGreedy: repeat[5] === "",
        groups: Array.from({ length: names.length - first }, (_value, offset) => first + offset),
      });
    }
    return bodies.length === 1 ? bodies[0] : { kind: "sequence", bodies };
  };

  const body = readChoice();
  if (index < source.length) throw new UnknownMatch();
  return { body, names };
};

interface Span {
  start: Place;
  end: Place;
}

type Captures = readonly (Span | undefined)[];

interface Found {
  end: Place;
  captures: Captures;
}

type Follow = (place: Place, captures: Captures) => Found | undefined;

/** A match of a pattern, whose texts may depend on the state. */
export interface PartedMatch {
  /** The text after the match before it. */
  between: JsValue;
  before: JsValue;
  end: Place;
  /** The whole match, then what each group captured. */
  getGroups: () => readonly JsValue[];
  names: readonly (string | undefined)[];
}

/** Lists the matches of a pattern in a text. */
export const listTextMatches = (
  text: TextPlaces,
  pattern: RegExp,
  isEvery: boolean,
  begin = text.start,
) => {
  const parts = text.parts;
  const settle = text.settle;
  const slice = text.slice;
  const read = readPattern(pattern);
  const isMultiline = pattern.multiline;
  if (
    pattern.unicode &&
    parts.some((part) => typeof part === "string" && /[\ud800-\udfff]/.test(part))
  ) {
    throw new UnknownMatch();
  }

  const listNext = (place: Place) => {
    const settled = settle(place);
    const part = parts[settled.part];
    return part === undefined
      ? ""
      : typeof part === "string"
        ? part[settled.offset]
        : settled.offset === 0 && part.width === undefined
          ? DIGITS.slice(1)
          : DIGITS;
  };

  const listPrevious = (place: Place) => {
    if (place.offset === MIDDLE) return DIGITS;
    const part = parts[place.offset === 0 ? place.part - 1 : place.part];
    if (part === undefined) return "";
    return typeof part === "string"
      ? place.offset === 0
        ? part.slice(-1)
        : part[place.offset - 1]
      : DIGITS;
  };

  const testAll = (characters: string, atom: Atom) => {
    const count = [...characters].filter(atom).length;
    if (count > 0 && count < characters.length) throw new UnknownMatch();
    return count > 0;
  };

  const advance = (place: Place, atom: Atom): Place | undefined => {
    const settled = settle(place);
    const characters = [...listNext(settled)];
    if (!characters.some(atom)) return undefined;
    if (!characters.every(atom) && !text.testDigit(settled, atom)) return undefined;
    if (settled.offset === MIDDLE) throw new UnknownMatch();
    return { part: settled.part, offset: settled.offset + 1 };
  };

  const isWord = (characters: string) =>
    characters !== "" && testAll(characters, (character) => /\w/.test(character));

  const isLineEnd = (characters: string) => isMultiline && /^[\n\r\u2028\u2029]$/.test(characters);

  const isAt = (left: Place, right: Place) =>
    left.part === right.part && left.offset === right.offset;

  const follow = (
    body: Pattern,
    place: Place,
    captures: Captures,
    next: Follow,
  ): Found | undefined => {
    switch (body.kind) {
      case "atom": {
        const after = advance(place, body.atom);
        return after === undefined ? undefined : next(after, captures);
      }
      case "start": {
        const before = listPrevious(place);
        return before === "" || isLineEnd(before) ? next(place, captures) : undefined;
      }
      case "end": {
        const after = listNext(place);
        return after === "" || isLineEnd(after) ? next(place, captures) : undefined;
      }
      case "boundary":
        return (isWord(listPrevious(place)) !== isWord(listNext(place))) !== body.isNegated
          ? next(place, captures)
          : undefined;
      case "look": {
        const found = follow(body.body, place, captures, (end, inner) => ({
          end,
          captures: inner,
        }));
        if (body.isNegated) return found === undefined ? next(place, captures) : undefined;
        return found === undefined ? undefined : next(place, found.captures);
      }
      case "group":
        return follow(body.body, place, captures, (end, inner) =>
          next(end, inner.with(body.index, { start: place, end })),
        );
      case "choice": {
        for (const choice of body.bodies) {
          const found = follow(choice, place, captures, next);
          if (found !== undefined) return found;
        }
        return undefined;
      }
      case "sequence": {
        const run = (position: number, from: Place, inner: Captures): Found | undefined =>
          position === body.bodies.length
            ? next(from, inner)
            : follow(body.bodies[position], from, inner, (after, captured) =>
                run(position + 1, after, captured),
              );
        return run(0, place, captures);
      }
      case "repeat":
        return repeat(body, place, captures, next, 0);
    }
  };

  const failsInside = (part: number, captures: Captures, next: Follow) => {
    if (next({ part, offset: MIDDLE }, captures) !== undefined) throw new UnknownMatch();
  };

  const repeat = (
    body: Extract<Pattern, { kind: "repeat" }>,
    start: Place,
    captures: Captures,
    next: Follow,
    count: number,
  ): Found | undefined => {
    if (count === body.most) return next(start, captures);
    const inner = body.body;
    const place = text.skipText(start);
    const part = parts[place.part];
    const isWhole =
      inner.kind === "atom" &&
      part !== undefined &&
      typeof part !== "string" &&
      [...DIGITS].every(inner.atom) &&
      count + (place.offset === 0 ? 1 : 0) >= body.least &&
      (body.most - count >= MOST_DIGITS ||
        (place.offset === 0 && !text.hasDigitAfter(part, body.most - count)));
    if (isWhole) {
      if (place.offset === MIDDLE) throw new UnknownMatch();
      const after = { part: place.part + 1, offset: 0 };
      const goOn = () => {
        if (body.most === Infinity) return repeat(body, after, captures, next, body.least);
        if (testAll(listNext(after), inner.atom)) throw new UnknownMatch();
        return next(after, captures);
      };
      const isEmptyAllowed = count >= body.least;
      if (!body.isGreedy) {
        const found = isEmptyAllowed ? next(place, captures) : undefined;
        if (found !== undefined) return found;
        failsInside(place.part, captures, next);
        return goOn();
      }
      const found = goOn();
      if (found !== undefined) return found;
      failsInside(place.part, captures, next);
      return isEmptyAllowed ? next(place, captures) : undefined;
    }
    const cleared = body.groups.reduce<Captures>(
      (kept, index) => (kept[index] === undefined ? kept : kept.with(index, undefined)),
      captures,
    );
    const isFree = count >= body.least;
    const runAgain = () =>
      follow(inner, place, cleared, (after, captured) =>
        isFree && isAt(after, place) ? undefined : repeat(body, after, captured, next, count + 1),
      );
    if (!isFree) return runAgain();
    return body.isGreedy
      ? (runAgain() ?? next(place, captures))
      : (next(place, captures) ?? runAgain());
  };

  const none: Captures = read.names.map(() => undefined);

  const find = (from: Place) => {
    const finish: Follow = (end, captures) => ({ end, captures });
    for (let part = from.part; part <= parts.length; part++) {
      const held = parts[part];
      const first = part === from.part ? from.offset : 0;
      const last = typeof held === "string" ? held.length - 1 : first;
      for (let offset = first; offset <= last; offset++) {
        const start = { part, offset };
        const found = follow(read.body, start, none, finish);
        if (found !== undefined) return { start, end: found.end, captures: found.captures };
        if (pattern.sticky) return undefined;
      }
      if (held !== undefined && typeof held !== "string") {
        failsInside(part, none, (place, captures) => follow(read.body, place, captures, finish));
      }
    }
    return undefined;
  };

  const describe = (match: Span & { captures: Captures }): Omit<PartedMatch, "between"> => ({
    before: slice(text.start, match.start),
    end: match.end,
    getGroups: () => [
      slice(match.start, match.end),
      ...match.captures
        .slice(1)
        .map((span) => (span === undefined ? undefined : slice(span.start, span.end))),
    ],
    names: read.names,
  });

  const matches: PartedMatch[] = [];
  let from = settle(begin);
  let kept = text.start;
  for (;;) {
    const match = find(from);
    if (match === undefined) break;
    matches.push({ ...describe(match), between: slice(kept, match.start) });
    kept = match.end;
    if (!isEvery) break;
    const ended = settle(match.end);
    if (!isAt(settle(match.start), ended)) {
      from = ended;
      continue;
    }
    const part = parts[ended.part];
    if (part === undefined) break;
    if (typeof part !== "string") throw new UnknownMatch();
    from = { part: ended.part, offset: ended.offset + 1 };
  }
  const last = kept;
  return { matches, getRest: () => slice(last, text.end) };
};
