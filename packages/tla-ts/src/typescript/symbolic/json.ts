import { isErrorNamed } from "../../realm-checks";
import { getRelation } from "./arithmetic";
import { isNumber, type Tools } from "./builtin-tools";
import type { Heap } from "./heap";
import { isMaybeBuiltin, JsObject, type JsValue, Quotient, Symbolic } from "./values";
import { FILLED_TEXT } from "./text-parts";

const MOST_NESTED = 400;

const MOST_SPACES = 10;

/** Adds JSON, over values that the state doesn't change. */
export const addJson = (
  heap: Heap,
  globals: JsObject,
  tools: Tools,
  toNumber: (value: JsValue) => JsValue,
) => {
  const isCallable = (value: JsValue): value is JsObject =>
    heap.isObject(value) && value.call !== undefined;

  const isList = (value: JsObject): boolean => {
    let current = value;
    for (;;) {
      if (current.proxy === undefined) return current.className === "Array";
      current = current.proxy.target;
    }
  };

  const listKeys = (object: JsObject) =>
    heap
      .getKeys(object)
      .filter((key) => typeof key === "string" && heap.getOwn(object, key)?.isEnumerable === true)
      .map(String);

  const unwrap = (value: JsValue): JsValue => {
    if (!(value instanceof JsObject)) return value;
    const held = value.primitive;
    if (typeof held === "string") return heap.toText(value);
    if (isNumber(held)) return toNumber(value);
    return held === undefined || typeof held === "symbol" ? value : held;
  };

  const requireKnownPrimitive = (value: JsValue) => {
    heap.requireDescribed(value);
    if (isMaybeBuiltin(value) && !isCallable(value)) {
      throw heap.refuse("the primitive that an object from a caller may hold");
    }
  };

  const countSpaces = (size: JsValue) => {
    let spaces = 0;
    while (spaces < MOST_SPACES && heap.test(getRelation(">=", size, spaces + 1, heap.node))) {
      spaces++;
    }
    return spaces;
  };

  const isName = (value: JsValue) => {
    requireKnownPrimitive(value);
    const held = value instanceof JsObject ? value.primitive : value;
    return heap.isText(held) || isNumber(held);
  };

  const stringify = (value: JsValue, replacer: JsValue, gap: string) => {
    const allowed =
      replacer instanceof JsObject && replacer.call === undefined && isList(replacer)
        ? [...new Set(tools.list(replacer).filter(isName).map(heap.toText))]
        : undefined;
    const open: JsObject[] = [];

    const write = (holder: JsObject, key: string): string | undefined => {
      let inner = heap.get(holder, key);
      if (inner instanceof JsObject || typeof inner === "bigint") {
        const convert = heap.get(inner, "toJSON");
        if (isCallable(convert)) inner = heap.call(convert, inner, [key]);
      }
      if (isCallable(replacer)) inner = heap.call(replacer, holder, [key, inner]);
      inner = unwrap(inner);
      if (!(inner instanceof JsObject)) {
        if (typeof inner === "bigint") {
          throw heap.createError("TypeError", "Do not know how to serialize a BigInt");
        }
        if (inner instanceof Symbolic && (inner.type === "number" || inner.type === "string")) {
          heap.requireKnown(inner);
          heap.followText(inner);
          return `\0${inner.type} ${inner.value.text}\0`;
        }
        return JSON.stringify(heap.toConcrete(inner, "text that depends on the state"));
      }
      if (inner.call !== undefined) return undefined;
      if (open.includes(inner)) {
        throw heap.createError("TypeError", "Converting circular structure to JSON");
      }
      if (open.length === MOST_NESTED) throw heap.refuse("JSON of a value that nests so deep");
      open.push(inner);
      const text = isList(inner) ? writeList(inner) : writeObject(inner);
      open.pop();
      return text;
    };

    const wrap = (start: string, parts: readonly string[], end: string) => {
      const indent = gap.repeat(open.length);
      return parts.length === 0
        ? `${start}${end}`
        : gap === ""
          ? `${start}${parts.join(",")}${end}`
          : `${start}\n${indent}${parts.join(`,\n${indent}`)}\n${gap.repeat(open.length - 1)}${end}`;
    };

    const writeList = (list: JsObject) =>
      wrap(
        "[",
        Array.from(
          { length: tools.getLength(list) },
          (_value, index) => write(list, String(index)) ?? "null",
        ),
        "]",
      );

    const writeObject = (object: JsObject) =>
      wrap(
        "{",
        (allowed ?? listKeys(object)).flatMap((key) => {
          const text = write(object, key);
          return text === undefined ? [] : [`${JSON.stringify(key)}:${gap && " "}${text}`];
        }),
        "}",
      );

    const text = write(heap.createPlain([["", value]]), "");
    return text?.includes("\0")
      ? heap.createText(`of JSON ${JSON.stringify(text)}`, FILLED_TEXT)
      : text;
  };

  const revive = (holder: JsObject, key: string, reviver: JsValue): JsValue => {
    const value = heap.get(holder, key);
    if (value instanceof JsObject) {
      for (const inner of listKeys(value)) {
        const revived = revive(value, inner, reviver);
        if (revived === undefined) heap.remove(value, inner);
        else heap.set(value, inner, revived);
      }
    }
    return heap.call(reviver, holder, [key, value]);
  };

  const json = heap.createPlain();
  heap.bindHost(json, JSON);

  const parseText = (text: string): unknown => {
    try {
      return JSON.parse(text);
    } catch (error) {
      if (!isErrorNamed(error, "SyntaxError")) throw error;
      throw heap.createHostError("SyntaxError", error.message);
    }
  };
  tools.addMethods(json, {
    parse: (_receiver, args) => {
      const text = heap.toText(args[0]);
      const parsed: unknown = parseText(text);
      const value = tools.fromHost(parsed);
      return isCallable(args[1]) ? revive(heap.createPlain([["", value]]), "", args[1]) : value;
    },
    stringify: (_receiver, args) => {
      requireKnownPrimitive(args[2]);
      const given = unwrap(args[2]);
      if (given instanceof Symbolic && heap.isText(given)) {
        const text = stringify(args[0], args[1], " ");
        return typeof text === "string" && !text.includes("\n")
          ? text
          : text && heap.createUnknown("string");
      }
      const space =
        given instanceof Quotient || (given instanceof Symbolic && given.type === "number")
          ? countSpaces(given)
          : given;
      return stringify(
        args[0],
        args[1],
        typeof space === "number"
          ? " ".repeat(Math.max(0, Math.min(MOST_SPACES, Math.trunc(space))))
          : typeof space === "string"
            ? space.slice(0, MOST_SPACES)
            : "",
      );
    },
  });
  heap.defineHidden(globals, "JSON", json);
};
