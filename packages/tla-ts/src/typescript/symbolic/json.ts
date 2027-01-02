import { isErrorNamed } from "../../realm-checks";
import { getRelation } from "./arithmetic";
import { isNumber, type Tools } from "./builtin-tools";
import { getKeyValue, type Heap } from "./heap";
import { isMaybeBuiltin, JsObject, type JsValue, Quotient, Symbolic, TextKey } from "./values";
import { FILLED_TEXT } from "./text-parts";

const MOST_NESTED = 400;

const MOST_SPACES = 10;

interface FilledText {
  text: string;
  parts: ReadonlyMap<string, Symbolic>;
}

/** Adds JSON, over values that the state doesn't change. */
export const addJson = (
  heap: Heap,
  globals: JsObject,
  tools: Tools,
  toNumber: (value: JsValue) => JsValue,
) => {
  const filledTexts = new Map<string, FilledText>();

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
      .filter((key) => typeof key !== "symbol")
      .filter((key) => heap.getOwn(object, key)?.isEnumerable === true);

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
    const parts = new Map<string, Symbolic>();

    const writeUnknown = (part: Symbolic) => {
      heap.requireKnown(part);
      heap.followText(part);
      const name = `\0${part.type} ${part.value.text}\0`;
      parts.set(name, part);
      return name;
    };

    const write = (holder: JsObject, key: string | TextKey): string | undefined => {
      let inner = heap.get(holder, key);
      if (inner instanceof JsObject || typeof inner === "bigint") {
        const convert = heap.get(inner, "toJSON");
        if (isCallable(convert)) inner = heap.call(convert, inner, [getKeyValue(key)]);
      }
      if (isCallable(replacer)) inner = heap.call(replacer, holder, [getKeyValue(key), inner]);
      inner = unwrap(inner);
      if (!(inner instanceof JsObject)) {
        if (typeof inner === "bigint") {
          throw heap.createError("TypeError", "Do not know how to serialize a BigInt");
        }
        if (inner instanceof Symbolic && (inner.type === "number" || inner.type === "string")) {
          return writeUnknown(inner);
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
          const name = key instanceof TextKey ? writeUnknown(key.text) : JSON.stringify(key);
          return text === undefined ? [] : [`${name}:${gap && " "}${text}`];
        }),
        "}",
      );

    const text = write(heap.createPlain([["", value]]), "");
    if (text?.includes("\0") !== true) return text;
    const filled = text.split(/(\0[^\0]*\0)/).reduce<JsValue>((known, piece) => {
      const part = parts.get(piece);
      if (part === undefined) return heap.joinTexts(known, piece);
      const isInteger = part.type === "number";
      const label = `of JSON ${JSON.stringify(part.value.text)}`;
      return heap.joinTexts(known, isInteger ? part : heap.createText(label, FILLED_TEXT));
    }, "");
    if (filled instanceof Symbolic) filledTexts.set(filled.value.text, { text, parts });
    return filled;
  };

  const fillHoles = (value: JsValue, holes: ReadonlyMap<string, Symbolic>): JsValue => {
    if (typeof value === "string") return holes.get(value) ?? value;
    if (!(value instanceof JsObject)) return value;
    if (isList(value)) {
      return heap.createArray(tools.list(value).map((part) => fillHoles(part, holes)));
    }
    return heap.createPlain(
      heap.getKeys(value).map((key) => {
        const hole = typeof key === "string" ? holes.get(key) : undefined;
        return [
          hole === undefined ? key : heap.toKey(hole),
          fillHoles(heap.get(value, key), holes),
        ];
      }),
    );
  };

  const revive = (holder: JsObject, key: string | TextKey, reviver: JsValue): JsValue => {
    const value = heap.get(holder, key);
    if (value instanceof JsObject) {
      for (const inner of listKeys(value)) {
        const revived = revive(value, inner, reviver);
        if (revived === undefined) heap.remove(value, inner);
        else heap.set(value, inner, revived);
      }
    }
    return heap.call(reviver, holder, [getKeyValue(key), value]);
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

  const parseFilled = (filled: FilledText) => {
    let mark = "?";
    while (filled.text.includes(mark)) mark += "?";
    const holes = new Map([...filled.parts.values()].map((part, index) => [mark + index, part]));
    let text = filled.text;
    for (const [index, name] of [...filled.parts.keys()].entries()) {
      text = text.replaceAll(name, () => `"${mark}${index}"`);
    }
    return fillHoles(tools.fromHost(parseText(text)), holes);
  };

  tools.addMethods(json, {
    parse: (_receiver, args) => {
      const given = args[0];
      const filled = given instanceof Symbolic ? filledTexts.get(given.value.text) : undefined;
      const value =
        filled === undefined ? tools.fromHost(parseText(heap.toText(given))) : parseFilled(filled);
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
