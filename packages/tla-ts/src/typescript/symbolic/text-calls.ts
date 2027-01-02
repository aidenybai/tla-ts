import { getPresent } from "../../get-present";
import { getArithmetic, getRelation, type Relation } from "./arithmetic";
import type { Heap } from "./heap";
import { dropShared, FILLED_TEXT, UNKNOWN_TEXT, type Side, type TextPart } from "./text-parts";
import { Impossible, isPrimitive, isSame, type JsValue, type Symbolic } from "./values";

const MOST_COPIES = 100;

const LONGEST_PADDING = 10_000;

const ASCII = /^[\0-\x7f]*$/;

type TextCall = (text: JsValue, args: readonly JsValue[]) => JsValue;

/** Creates String's methods for a text that the proof knows in part. */
export const createTextCalls = (heap: Heap) => {
  const getLength = (text: JsValue) => heap.get(text, "length");

  const isRelated = (relation: Relation, left: JsValue, right: JsValue) =>
    heap.test(getRelation(relation, left, right, heap.node));

  const add = (left: JsValue, right: JsValue) => getArithmetic("+", left, right, heap.node);

  const subtract = (left: JsValue, right: JsValue) => getArithmetic("-", left, right, heap.node);

  const join = (parts: readonly JsValue[]) =>
    parts.reduce<JsValue>((joined, part) => heap.joinTexts(joined, part), "");

  const isEmpty = (text: JsValue) => heap.test(heap.equals(text, ""));

  const describe = (name: string, values: readonly JsValue[]) =>
    `of ${name} ${JSON.stringify(values.map(heap.getLabel))}`;

  const createSized = (label: string, length: JsValue): JsValue => {
    if (!isRelated(">", length, 0)) return "";
    const text = heap.createText(label, FILLED_TEXT);
    heap.unknownTextLengths.set(text.value.text, length);
    return text;
  };

  const createCount = (label: string) => {
    const count = getPresent(heap.createUnknownCount)(label, Infinity);
    heap.noteFollowable(count);
    return count;
  };

  const createShorter = (label: string, text: JsValue) => {
    const length = subtract(getLength(text), createCount(`what is cut off ${label}`));
    if (isRelated("<", length, 0)) throw new Impossible();
    return createSized(label, length);
  };

  const getEnd = (parts: readonly TextPart[], side: Side) => {
    const part = parts.at(side === "end" ? -1 : 0);
    return typeof part === "string" ? part : "";
  };

  const isAtEnd = (text: JsValue, needle: JsValue, side: Side) => {
    const rest = dropShared(heap.listTextParts(text), heap.listTextParts(needle), side);
    if (rest === undefined) return false;
    if (rest.second.length === 0) return true;
    if (typeof needle === "string" && heap.lacksText(heap.listTextParts(text), needle))
      return false;
    return rest.first.length === 0 && rest.second.some((part) => typeof part === "string")
      ? false
      : undefined;
  };

  const ask = (name: string, values: readonly JsValue[]) => {
    const answer = heap.getUnknown(describe(name, values), name);
    heap.noteFollowable(answer);
    return answer;
  };

  const askHolding = (text: JsValue, needle: JsValue) =>
    isAtEnd(text, needle, "start") === true ||
    isAtEnd(text, needle, "end") === true ||
    heap
      .listTextParts(text)
      .some((part) =>
        typeof part === "string" && typeof needle === "string"
          ? part.includes(needle)
          : isSame(part, needle),
      ) ||
    (!(typeof needle === "string" && heap.lacksText(heap.listTextParts(text), needle)) &&
      ask("includes", [text, needle]));

  const cut = (text: JsValue, from: number, until: number | undefined): JsValue => {
    const parts = heap.listTextParts(text);
    const start = getEnd(parts, "start");
    const end = getEnd(parts, "end");
    if (from >= 0 && until !== undefined && until >= 0 && until <= start.length)
      return start.slice(from, until);
    if (from < 0 && -from <= end.length && (until === undefined || until < 0))
      return end.slice(from, until);
    if (
      from >= 0 &&
      from <= start.length &&
      (until === undefined || (until < 0 && -until <= end.length))
    ) {
      const shorter = until === undefined ? parts : [...parts.slice(0, -1), end.slice(0, until)];
      return join(start === "" ? shorter : [start.slice(from), ...shorter.slice(1)]);
    }
    const length = getLength(text);
    const place = (index: number) => {
      if (index >= 0) return isRelated("<", length, index) ? length : index;
      return isRelated("<", length, -index) ? 0 : add(length, index);
    };
    const last = until === undefined ? length : place(until);
    return createSized(describe("slice", [text, from, until]), subtract(last, place(from)));
  };

  const toPlace = (value: JsValue, missing: number | undefined) =>
    value === undefined
      ? missing
      : isPrimitive(value) && typeof value !== "symbol" && typeof value !== "bigint"
        ? Math.trunc(Number(value)) || 0
        : undefined;

  const isFollowed = (value: JsValue, place: number | undefined) =>
    value === undefined || Number.isSafeInteger(place);

  const trimSide = (text: JsValue, side: Side): JsValue => {
    const parts = heap.listTextParts(text);
    const trim = (part: string) => (side === "end" ? part.trimEnd() : part.trimStart());
    const ordered = side === "end" ? parts.toReversed() : parts;
    const kept = ordered.findIndex((part) => typeof part === "string" && trim(part) !== "");
    const literal = ordered[kept];
    const joinInOrder = (inner: readonly JsValue[]) =>
      join(side === "end" ? inner.toReversed() : inner);
    if (typeof literal !== "string") {
      return parts.length === 0 ? "" : createShorter(describe(`trim ${side}`, [text]), text);
    }
    const trimmed = trim(literal);
    const others = ordered.slice(kept + 1);
    if (kept === 0) return joinInOrder([trimmed, ...others]);
    const space =
      side === "end" ? literal.slice(trimmed.length) : literal.slice(0, -trimmed.length);
    const outer = joinInOrder([...ordered.slice(0, kept), space]);
    return joinInOrder([
      createShorter(describe(`trim ${side}`, [outer, text]), outer),
      trimmed,
      ...others,
    ]);
  };

  const changeCase = (name: "toLowerCase" | "toUpperCase", text: JsValue) => {
    const parts = heap.listTextParts(text);
    const isPlain = parts.every((part) => typeof part !== "string" || ASCII.test(part));
    return join(
      (isPlain ? parts : [text]).map((part, index) => {
        if (typeof part === "string") return part[name]();
        return isEmpty(part)
          ? ""
          : heap.createText(describe(`${name} ${index}`, [text]), FILLED_TEXT);
      }),
    );
  };

  const pad = (text: JsValue, args: readonly JsValue[], side: Side) => {
    const length = toPlace(args[0], 0);
    const filler = args[1] === undefined ? " " : heap.getText(args[1]);
    if (length === undefined || length > LONGEST_PADDING) throw heap.refuseValue(UNKNOWN_TEXT);
    const size = getLength(text);
    if (isRelated(">=", size, length) || isEmpty(filler)) return text;
    const padding = createSized(
      describe(`padding at the ${side}`, [text, length, filler]),
      subtract(length, size),
    );
    return side === "end" ? join([text, padding]) : join([padding, text]);
  };

  const createReplaced = (name: string, values: readonly JsValue[]) =>
    heap.createText(describe(name, values), "STRING");

  const replace = (text: JsValue, args: readonly JsValue[], options: { isEvery: boolean }) => {
    const isEvery = options.isEvery;
    const needle = heap.getText(args[0]);
    const written = heap.getText(args[1]);
    const isLiteral = typeof needle === "string" && typeof written === "string";
    const parts = heap.listTextParts(text);
    const start = getEnd(parts, "start");
    if (isLiteral && !written.includes("$")) {
      if (isEvery && needle.length === 1) {
        return join(
          parts.map((part) => {
            if (typeof part === "string") return part.replaceAll(needle, () => written);
            return heap.test(askHolding(part, needle))
              ? createReplaced("replaceAll", [part, needle, written])
              : part;
          }),
        );
      }
      if (!isEvery && start.includes(needle)) {
        return join([start.replace(needle, () => written), ...parts.slice(start === "" ? 0 : 1)]);
      }
    }
    return heap.test(askHolding(text, needle))
      ? createReplaced(isEvery ? "replaceAll" : "replace", [text, needle, written])
      : text;
  };

  const split = (text: JsValue, args: readonly JsValue[]) => {
    if (args[1] !== undefined) throw heap.refuseValue(UNKNOWN_TEXT);
    if (args[0] === undefined) return heap.createArray([text]);
    const separator = heap.getText(args[0]);
    if (separator === "" || typeof separator !== "string") throw heap.refuseValue(UNKNOWN_TEXT);
    if (!heap.test(askHolding(text, separator))) return heap.createArray([text]);
    const known = getEnd(heap.listTextParts(text), "start").split(separator).slice(0, -1);
    const first = known.length === 0 ? [0, 1] : [known.length];
    return getPresent(heap.createUnknownList)(describe("split", [text, separator]), [
      ...known,
      ...first.map((index) => createReplaced(`split ${index}`, [text, separator])),
    ]);
  };

  const askEnd = (text: JsValue, needle: JsValue, side: Side): JsValue => {
    const known = isAtEnd(text, needle, side);
    if (known !== undefined) return known;
    if (typeof needle !== "string") {
      return ask(side === "end" ? "endsWith" : "startsWith", [text, needle]);
    }
    if (isRelated("<", getLength(text), needle.length)) return false;
    const end = side === "end" ? cut(text, -needle.length, undefined) : cut(text, 0, needle.length);
    return heap.equals(end, needle);
  };

  const findIndex = (text: JsValue, args: readonly JsValue[], side: Side) => {
    if (args[1] !== undefined) return heap.createUnknown("number");
    const needle = heap.getText(args[0]);
    const literal = getEnd(heap.listTextParts(text), side);
    const length = getLength(text);
    if (needle === "") return side === "end" ? length : 0;
    if (typeof needle === "string" && literal.includes(needle)) {
      return side === "end"
        ? add(subtract(length, literal.length), literal.lastIndexOf(needle))
        : literal.indexOf(needle);
    }
    if (!heap.test(askHolding(text, needle))) return -1;
    if (heap.test(askEnd(text, needle, side))) {
      return side === "end" ? subtract(length, getLength(needle)) : 0;
    }
    const index = createCount(describe(`the index from the ${side}`, [text, needle]));
    if (isRelated(">", add(index, getLength(needle)), length)) throw new Impossible();
    return index;
  };

  const getUnit = (text: JsValue, index: number): JsValue => {
    const parts = heap.listTextParts(text);
    const start = getEnd(parts, "start");
    if (index < 0) {
      const end = getEnd(parts, "end");
      if (-index <= end.length) return end.at(index);
      return isRelated("<", getLength(text), -index)
        ? undefined
        : createSized(describe("slice", [text, index, index === -1 ? undefined : index + 1]), 1);
    }
    if (index < start.length) return start[index];
    return isRelated(">", getLength(text), index)
      ? createSized(describe("slice", [text, index, index + 1]), 1)
      : undefined;
  };

  const getCode = (text: JsValue, args: readonly JsValue[], options: { isPoint: boolean }) => {
    const isPoint = options.isPoint;
    const index = toPlace(args[0], 0);
    if (index === undefined) return heap.createUnknown("number");
    if (index < 0) return isPoint ? undefined : NaN;
    const unit = getUnit(text, index);
    const next = isPoint ? getUnit(text, index + 1) : "";
    const isKnown = typeof unit === "string" && (!isPoint || !/[\ud800-\udbff]/.test(unit));
    if (isKnown) return unit.charCodeAt(0);
    if (unit === undefined) return isPoint ? undefined : NaN;
    if (typeof unit === "string" && typeof next === "string") return (unit + next).codePointAt(0);
    return createCount(describe(isPoint ? "the code point" : "the code", [text, index]));
  };

  const calls = new Map<string, TextCall>(
    Object.entries({
      toString: (text: JsValue) => text,
      concat: (text, args) => join([text, ...args.map(heap.getText)]),
      startsWith: (text, args) =>
        args[1] === undefined
          ? askEnd(text, heap.getText(args[0]), "start")
          : heap.createUnknown("boolean"),
      endsWith: (text, args) =>
        args[1] === undefined
          ? askEnd(text, heap.getText(args[0]), "end")
          : heap.createUnknown("boolean"),
      includes: (text, args) =>
        args[1] === undefined
          ? askHolding(text, heap.getText(args[0]))
          : heap.createUnknown("boolean"),
      indexOf: (text, args) => findIndex(text, args, "start"),
      lastIndexOf: (text, args) => findIndex(text, args, "end"),
      slice: (text, args) => {
        const from = toPlace(args[0], 0);
        const until = toPlace(args[1], undefined);
        return from === undefined || !isFollowed(args[0], from) || !isFollowed(args[1], until)
          ? heap.createUnknown("string")
          : cut(text, from, until);
      },
      substring: (text, args) => {
        const from = toPlace(args[0], 0);
        const until = toPlace(args[1], undefined);
        if (from === undefined || !isFollowed(args[0], from) || !isFollowed(args[1], until)) {
          return heap.createUnknown("string");
        }
        const start = Math.max(from, 0);
        if (until === undefined) return cut(text, start, undefined);
        const end = Math.max(until, 0);
        return cut(text, Math.min(start, end), Math.max(start, end));
      },
      substr: (text, args) => {
        const from = toPlace(args[0], 0);
        const size = toPlace(args[1], undefined);
        if (from === undefined || from < 0 || !isFollowed(args[0], from)) {
          return heap.createUnknown("string");
        }
        if (!isFollowed(args[1], size)) return heap.createUnknown("string");
        return cut(text, from, size === undefined ? undefined : from + Math.max(size, 0));
      },
      trimStart: (text) => trimSide(text, "start"),
      trimEnd: (text) => trimSide(text, "end"),
      trim: (text) => trimSide(trimSide(text, "start"), "end"),
      toLowerCase: (text) => changeCase("toLowerCase", text),
      toUpperCase: (text) => changeCase("toUpperCase", text),
      repeat: (text, args) => {
        const count = toPlace(args[0], 0);
        if (count === undefined || count < 0 || count > MOST_COPIES) {
          throw heap.refuseValue(UNKNOWN_TEXT);
        }
        return join(Array.from({ length: count }, () => text));
      },
      padStart: (text, args) => pad(text, args, "start"),
      padEnd: (text, args) => pad(text, args, "end"),
      replace: (text, args) => replace(text, args, { isEvery: false }),
      replaceAll: (text, args) => replace(text, args, { isEvery: true }),
      split,
      normalize: (text, args) =>
        isEmpty(text) ? "" : heap.createText(describe("normalize", [text, args[0]]), FILLED_TEXT),
      at: (text, args) => {
        const index = toPlace(args[0], 0);
        if (index === undefined) throw heap.refuseValue(UNKNOWN_TEXT);
        return getUnit(text, index);
      },
      charAt: (text, args) => {
        const index = toPlace(args[0], 0);
        if (index === undefined) return heap.createUnknown("string");
        return index < 0 ? "" : (getUnit(text, index) ?? "");
      },
      charCodeAt: (text, args) => getCode(text, args, { isPoint: false }),
      codePointAt: (text, args) => getCode(text, args, { isPoint: true }),
    } satisfies Record<string, TextCall>),
  );

  const toNumber = (text: Symbolic) => {
    heap.followText(text);
    const start = getEnd(heap.listTextParts(text), "start").trimStart();
    if (/^[^\d.+\-I]/.test(start) || !heap.test(ask("isNumeric", [text]))) return NaN;
    return heap.createUnknown("number");
  };

  const parseNumber = (name: string, text: Symbolic, radix: JsValue) => {
    heap.followText(text);
    const isNumeric = heap.test(ask(`${name} finds a number in`, [text, radix]));
    return isNumeric ? heap.createUnknown("number") : NaN;
  };

  const formatNumber = (value: Symbolic, args: readonly JsValue[]) => {
    heap.followText(value);
    return heap.createText(describe("toFixed", [value, ...args]), FILLED_TEXT);
  };

  return { calls, getUnit, toNumber, parseNumber, formatNumber };
};
