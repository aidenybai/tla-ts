import type { Method, Tools } from "./builtin-tools";
import { getArithmetic, getRelation, type Relation } from "./arithmetic";
import type { Heap } from "./heap";
import { createIterator } from "./iteration";
import { getPresent } from "../../get-present";
import { listTextMatches, type PartedMatch } from "./text-patterns";
import { createTextPlaces, UnknownMatch, type TextPlaces } from "./text-places";
import { createInteger, isPlainReplacement } from "./texts";
import { createDataProperty, JsObject, Symbolic, type JsValue, type TextPart } from "./values";

type TextMethod = (text: TextPlaces, args: readonly JsValue[], receiver: JsValue) => JsValue;

export type TextMethods = ReturnType<typeof createTextMethods>;

const FIRST_STAND_IN = 712_358_140_000_000;

const FIRST_DIGIT = "0".charCodeAt(0);

const STAND_IN = /(712358140\d{6})/;

const NORMAL_FORMS = new Set(["NFC", "NFD", "NFKC", "NFKD"]);

const NUMERIC = /^[\s\da-fA-FxXoOInity.+-]*$/;

export const createTextMethods = (heap: Heap, tools: Tools) => {
  const isParted = (value: JsValue) => value instanceof Symbolic && value.parts !== undefined;

  const attempt = (value: JsValue, run: (text: TextPlaces) => JsValue): JsValue => {
    const parts = heap.readTextParts(value);
    if (parts === undefined) return undefined;
    try {
      return run(createTextPlaces(heap, parts));
    } catch (error) {
      if (error instanceof UnknownMatch) return undefined;
      throw error;
    }
  };

  const getPattern = (value: JsValue) => {
    if (value instanceof JsObject && value.pattern !== undefined) return value.pattern;
    if (typeof value !== "string") throw new UnknownMatch();
    return new RegExp(RegExp.escape(value));
  };

  const createMatch = (match: PartedMatch, input: JsValue) => {
    const captured = match.getGroups();
    const array = heap.createArray(captured);
    const groups = heap.createObject("Object", null);
    for (const [index, name] of match.names.entries()) {
      if (name !== undefined)
        groups.properties.set(String(name), createDataProperty(captured[index]));
    }
    array.properties.set("index", createDataProperty(heap.get(match.before, "length")));
    array.properties.set("input", createDataProperty(input));
    array.properties.set(
      "groups",
      createDataProperty(groups.properties.size > 0 ? groups : undefined),
    );
    return array;
  };

  const execute = (pattern: JsValue, value: JsValue) => {
    const isInteger = value instanceof Symbolic && value.type === "number";
    const input = isInteger ? heap.joinTexts("", value) : value;
    if (!isParted(input)) return undefined;
    return attempt(input, (text) => {
      const read = getPattern(pattern);
      if (read.sticky || read.hasIndices) throw new UnknownMatch();
      const last = read.global ? heap.get(pattern, "lastIndex") : 0;
      if (typeof last !== "number") throw new UnknownMatch();
      const first = Math.max(last, 0);
      const match =
        text.countUntil(first) < first
          ? undefined
          : listTextMatches(text, read, false, text.getPlace(first)).matches[0];
      const next = match === undefined || !read.global ? 0 : text.countBefore(match.end);
      const found = match === undefined ? null : createMatch(match, input);
      if (next !== last) heap.set(pattern, "lastIndex", next);
      return found;
    });
  };

  const expand = (replacement: string, match: PartedMatch) =>
    replacement
      .split(/(\$(?:[$&`']|\d\d?|<))/)
      .map((piece, index): JsValue => {
        if (index % 2 === 0) return piece;
        if (piece === "$$") return "$";
        if (piece === "$&") return match.getGroups()[0];
        const position = Number(piece.slice(1));
        if (!(position > 0 && position < match.getGroups().length)) throw new UnknownMatch();
        return match.getGroups()[position] ?? "";
      })
      .reduce(heap.joinTexts, "");

  const replace =
    (isAll: boolean): TextMethod =>
    (text, args, receiver) => {
      const pattern = getPattern(args[0]);
      if (pattern.sticky) throw new UnknownMatch();
      const target = args[1];
      const isCall = target instanceof JsObject && target.call !== undefined;
      if (!isCall && typeof target !== "string" && !isPlainReplacement(target)) {
        throw new UnknownMatch();
      }
      const isEvery = pattern.global || (isAll && typeof args[0] === "string");
      const found = listTextMatches(text, pattern, isEvery);
      return heap.joinTexts(
        found.matches.reduce<JsValue>((result, match) => {
          const written =
            typeof target === "string"
              ? expand(target, match)
              : isCall
                ? heap.call(target, undefined, [
                    ...match.getGroups(),
                    heap.get(match.before, "length"),
                    receiver,
                  ])
                : target;
          if (isCall && match.names.some((name) => name !== undefined)) throw new UnknownMatch();
          return heap.joinTexts(heap.joinTexts(result, match.between), written);
        }, ""),
        found.getRest(),
      );
    };

  const split: TextMethod = (text, args, receiver) => {
    if (args[0] === undefined) return heap.createArray([receiver]);
    if (args[1] !== undefined || args[0] === "") throw new UnknownMatch();
    const found = listTextMatches(text, getPattern(args[0]), true);
    if (found.matches.some((match) => match.getGroups()[0] === "")) throw new UnknownMatch();
    return heap.createArray([
      ...found.matches.flatMap((match) => [match.between, ...match.getGroups().slice(1)]),
      found.getRest(),
    ]);
  };

  const readIndex = (value: JsValue, missing: number) => {
    if (value === undefined) return missing;
    const index =
      value instanceof Symbolic && value.value.textLength ? heap.toConcrete(value) : value;
    if (typeof index !== "number" || Number.isNaN(index)) throw new UnknownMatch();
    return Math.trunc(index);
  };

  const getSlicePlace = (text: TextPlaces, index: number) =>
    index === Infinity ? text.end : index < 0 ? text.getPlaceFromEnd(-index) : text.getPlace(index);

  const isBefore = (text: TextPlaces, from: number, until: number) =>
    from < 0 === until < 0 || until === Infinity
      ? from < until
      : text.countUntil(Math.abs(from) + Math.abs(until)) >= Math.abs(from) + Math.abs(until)
        ? from >= 0
        : undefined;

  const slice = (text: TextPlaces, from: number, until: number) => {
    const isKept = isBefore(text, from, until);
    if (isKept === undefined) throw new UnknownMatch();
    return isKept ? text.slice(getSlicePlace(text, from), getSlicePlace(text, until)) : "";
  };

  const mapLetters = (text: TextPlaces, change: (letters: string) => string) =>
    text.parts
      .map((part) => (typeof part === "string" ? change(part) : createInteger(part)))
      .reduce(heap.joinTexts, "");

  const trim =
    (isStart: boolean, isEnd: boolean): TextMethod =>
    (text) =>
      text.parts
        .map((part, index) => {
          if (typeof part !== "string") return createInteger(part);
          const started = isStart && index === 0 ? part.trimStart() : part;
          return isEnd && index === text.parts.length - 1 ? started.trimEnd() : started;
        })
        .reduce<JsValue>(heap.joinTexts, "");

  const pad =
    (isStart: boolean): TextMethod =>
    (text, args, receiver) => {
      const length = readIndex(args[0], 0);
      const filler = args[1] === undefined ? " " : args[1];
      if (typeof filler !== "string" || length === Infinity) throw new UnknownMatch();
      const missing = length - text.countUntil(length);
      const added = "".padStart(missing, filler);
      return isStart ? heap.joinTexts(added, receiver) : heap.joinTexts(receiver, added);
    };

  const hasMatch = (text: TextPlaces, source: string) =>
    listTextMatches(text, new RegExp(source), false).matches.length > 0;

  const readSearched = (args: readonly JsValue[]) => {
    if (typeof args[0] !== "string" || args[1] !== undefined) throw new UnknownMatch();
    return RegExp.escape(args[0]);
  };

  const methods = new Map<string, TextMethod>([
    ["replace", replace(false)],
    ["replaceAll", replace(true)],
    [
      "match",
      (text, args, receiver) => {
        const pattern = args[0];
        if (!(pattern instanceof JsObject)) throw new UnknownMatch();
        if (!getPattern(pattern).global) return execute(pattern, receiver);
        const found = listTextMatches(text, getPattern(pattern), true).matches;
        return found.length === 0
          ? null
          : heap.createArray(found.map((match) => match.getGroups()[0]));
      },
    ],
    [
      "matchAll",
      (text, args, receiver) => {
        const pattern = getPattern(args[0]);
        if (!pattern.global) throw new UnknownMatch();
        const found = listTextMatches(text, pattern, true).matches;
        return createIterator(heap, found.map((match) => createMatch(match, receiver)).values());
      },
    ],
    [
      "search",
      (text, args) => {
        const match = listTextMatches(text, getPattern(args[0]), false).matches[0];
        return match === undefined ? -1 : heap.get(match.before, "length");
      },
    ],
    [
      "indexOf",
      (text, args) => {
        const pattern = new RegExp(readSearched([args[0]]));
        const first = text.getPlace(Math.max(0, readIndex(args[1], 0)));
        const match = listTextMatches(text, pattern, false, first).matches[0];
        return match === undefined ? -1 : heap.get(match.before, "length");
      },
    ],
    [
      "lastIndexOf",
      (text, args) => {
        if (typeof args[0] !== "string" || args[0].length !== 1) throw new UnknownMatch();
        const last = Math.max(0, readIndex(args[1], Infinity));
        const pattern = new RegExp(readSearched([args[0]]));
        const indices = listTextMatches(text, pattern, true).matches.map((match) =>
          heap.get(match.before, "length"),
        );
        return (
          indices.findLast(
            (index) => last === Infinity || heap.test(getRelation("<=", index, last, heap.node)),
          ) ?? -1
        );
      },
    ],
    ["includes", (text, args) => hasMatch(text, readSearched(args))],
    ["startsWith", (text, args) => hasMatch(text, `^${readSearched(args)}`)],
    ["endsWith", (text, args) => hasMatch(text, `${readSearched(args)}$`)],
    ["split", split],
    ["slice", (text, args) => slice(text, readIndex(args[0], 0), readIndex(args[1], Infinity))],
    [
      "substring",
      (text, args) => {
        const first = Math.max(0, readIndex(args[0], 0));
        const second = Math.max(0, readIndex(args[1], Infinity));
        return slice(text, Math.min(first, second), Math.max(first, second));
      },
    ],
    [
      "substr",
      (text, args) => {
        const first = readIndex(args[0], 0);
        const length = Math.max(0, readIndex(args[1], Infinity));
        const from = first < 0 && text.countUntil(-first) < -first ? 0 : first;
        const until = from + length;
        return slice(text, from, from < 0 && until >= 0 ? Infinity : until);
      },
    ],
    [
      "charAt",
      (text, args) => {
        const index = readIndex(args[0], 0);
        return index < 0 ? "" : text.readCharacter(index);
      },
    ],
    [
      "charCodeAt",
      (text, args) => {
        const index = readIndex(args[0], 0);
        const character = index < 0 ? "" : text.readCharacter(index);
        if (typeof character === "string") return character.charCodeAt(0);
        const digit = character instanceof Symbolic ? character.parts?.[0] : undefined;
        if (typeof digit !== "object") throw new UnknownMatch();
        return getArithmetic("+", createInteger(digit), FIRST_DIGIT, heap.node);
      },
    ],
    ["trim", trim(true, true)],
    ["trimStart", trim(true, false)],
    ["trimEnd", trim(false, true)],
    ["toLowerCase", (text) => mapLetters(text, (letters) => letters.toLowerCase())],
    ["toUpperCase", (text) => mapLetters(text, (letters) => letters.toUpperCase())],
    [
      "normalize",
      (text, args) => {
        const form = args[0] === undefined ? "NFC" : args[0];
        if (typeof form !== "string" || !NORMAL_FORMS.has(form)) throw new UnknownMatch();
        return mapLetters(text, (letters) => letters.normalize(form));
      },
    ],
    ["padStart", pad(true)],
    ["padEnd", pad(false)],
  ]);

  const extendStrings = () => {
    const prototype = heap.getPrototype("String");
    for (const [name, run] of methods) {
      const method: Method = (receiver, args) =>
        isParted(receiver) ? attempt(receiver, (text) => run(text, args, receiver)) : undefined;
      tools.extendMethod(prototype, name, method);
    }
  };

  const readInteger = (written: readonly TextPart[]) => {
    const parts = heap.joinLetters(written, 0);
    const first = parts[0];
    const sign = typeof first === "string" ? /^\s*([+-]?)0*$/.exec(first) : ["", ""];
    const integer = parts[sign === null || typeof first !== "string" ? 0 : 1];
    if (sign === null || integer === undefined || typeof integer === "string") return undefined;
    if (sign[1] === "-" && integer.width !== undefined) return undefined;
    const value = createInteger({ ...integer, width: integer.width === 1 ? 1 : undefined });
    return {
      value: sign[1] === "-" ? getArithmetic("-", 0, value, heap.node) : value,
      rest: parts.slice(typeof first === "string" ? 2 : 1),
    };
  };

  const readNumber = (value: JsValue): JsValue =>
    attempt(value, (text) => {
      const letters = text.parts.filter((part) => typeof part === "string").join("");
      if (!NUMERIC.test(letters) || letters.split(".").length > 2) return NaN;
      const read = readInteger(text.parts);
      if (read === undefined) return undefined;
      const rest = read.rest;
      return rest.length === 0 ||
        (rest.length === 1 && typeof rest[0] === "string" && /^(?:\.0*)?\s*$/.test(rest[0]))
        ? read.value
        : undefined;
    });

  const parseNumber = (value: JsValue, isInteger: boolean): JsValue => {
    if (value instanceof Symbolic && value.type === "number") return value;
    if (!isParted(value)) return undefined;
    return attempt(value, (text) => {
      const read = readInteger(text.parts);
      if (read === undefined) {
        const first = text.parts[0];
        return typeof first === "string" &&
          (isInteger
            ? /^\s*(?:[^\s\d+-]|[+-]?\d+[^\dxX])/
            : /^\s*(?:[^\s\d.+I-]|[+-]?\d+[^\d.eE])/
          ).test(first)
          ? isInteger
            ? parseInt(first, 10)
            : parseFloat(first)
          : undefined;
      }
      const next = read.rest[0];
      const isEnded =
        next === undefined ||
        (typeof next === "string" &&
          (isInteger
            ? /^[^\d]/
            : read.rest.length === 1
              ? /^(?:[^\d.eE]|\.0*(?:[^\deE]|$))/
              : /^[^\d.eE]/
          ).test(next));
      return isEnded ? read.value : undefined;
    });
  };

  const parseJson = (value: JsValue): JsValue => {
    if (!isParted(value)) return undefined;
    return attempt(value, (text) => {
      const letters = text.parts.map((part) => (typeof part === "string" ? part : " "));
      if (letters.some((part) => part.includes(String(FIRST_STAND_IN).slice(0, 8)))) {
        throw new UnknownMatch();
      }
      const integers = new Map<string, JsValue>();
      const json = text.parts
        .map((part, index) => {
          if (typeof part === "string") return part;
          if (part.width !== undefined) throw new UnknownMatch();
          if (/\\u[\da-f]{0,3}$/i.test(letters[index - 1] ?? "")) throw new UnknownMatch();
          const standIn = String(FIRST_STAND_IN + index);
          integers.set(standIn, createInteger(part));
          return standIn;
        })
        .join("");
      const left = new Set(integers.keys());
      const take = (digits: string) => {
        left.delete(digits);
        return getPresent(integers.get(digits));
      };
      const read = (parsed: unknown): JsValue => {
        if (typeof parsed === "number") {
          const digits = String(Math.abs(parsed));
          if (!integers.has(digits)) return parsed;
          const integer = take(digits);
          return parsed < 0 ? getArithmetic("-", 0, integer, heap.node) : integer;
        }
        if (typeof parsed === "string") {
          return parsed
            .split(STAND_IN)
            .map((piece) => (integers.has(piece) ? take(piece) : piece))
            .reduce<JsValue>(heap.joinTexts, "");
        }
        if (Array.isArray(parsed)) return heap.createArray(parsed.map(read));
        if (typeof parsed !== "object" || parsed === null) return tools.fromHost(parsed);
        const object = heap.createPlain();
        for (const [key, part] of Object.entries(parsed)) {
          object.properties.set(key, createDataProperty(read(part)));
        }
        return object;
      };
      const parsed: unknown = (() => {
        try {
          return JSON.parse(json);
        } catch {
          throw heap.createError("SyntaxError", "a text that JSON.parse can't read");
        }
      })();
      const result = read(parsed);
      if (left.size > 0) throw new UnknownMatch();
      return result;
    });
  };

  const compareCharacters = (relation: Relation, left: JsValue, right: JsValue): JsValue => {
    const codes = [left, right].map((value): JsValue => {
      if (typeof value === "string") return value.length === 1 ? value.charCodeAt(0) : undefined;
      const part = value instanceof Symbolic && value.parts?.length === 1 ? value.parts[0] : "";
      return typeof part === "object" && part.width === 1
        ? getArithmetic("+", createInteger(part), FIRST_DIGIT, heap.node)
        : undefined;
    });
    return codes.includes(undefined)
      ? undefined
      : getRelation(relation, codes[0], codes[1], heap.node);
  };

  return {
    compareCharacters,
    execute,
    extendStrings,
    isParted,
    parseJson,
    parseNumber,
    readNumber,
  };
};
