import type { Tools } from "./builtin-tools";
import type { Heap } from "./heap";
import type { TextMethods } from "./text-methods";
import { quoteTextParts } from "./texts";
import { JsObject, Symbolic, type JsValue } from "./values";

const MOST_NESTED = 400;

/** Adds JSON, over values that the state doesn't change. */
export const addJson = (heap: Heap, globals: JsObject, tools: Tools, texts: TextMethods) => {
  const isCallable = (value: JsValue): value is JsObject =>
    value instanceof JsObject && value.call !== undefined;

  const isList = (value: JsObject): boolean =>
    value.proxy === undefined ? value.className === "Array" : isList(value.proxy.target);

  const listKeys = (object: JsObject) =>
    heap
      .getKeys(object)
      .filter((key) => typeof key === "string" && heap.getOwn(object, key)?.isEnumerable === true)
      .map(String);

  const joinAll = (parts: readonly JsValue[]) => parts.reduce(heap.joinTexts, "");

  const separate = (parts: readonly JsValue[], separator: string) =>
    parts.flatMap((part, index) => (index === 0 ? [part] : [separator, part]));

  const stringify = (value: JsValue, replacer: JsValue, gap: string) => {
    const allowed =
      replacer instanceof JsObject && replacer.call === undefined && isList(replacer)
        ? [...new Set(tools.list(replacer).map(heap.toText))]
        : undefined;
    const open: JsObject[] = [];

    const write = (holder: JsObject, key: string): JsValue => {
      let inner = heap.get(holder, key);
      if (inner instanceof JsObject || typeof inner === "bigint") {
        const convert = heap.get(inner, "toJSON");
        if (isCallable(convert)) inner = heap.call(convert, inner, [key]);
      }
      if (isCallable(replacer)) inner = heap.call(replacer, holder, [key, inner]);
      if (!(inner instanceof JsObject)) {
        if (typeof inner === "bigint") {
          throw heap.createError("TypeError", "Do not know how to serialize a BigInt");
        }
        if (inner instanceof Symbolic && inner.type === "number") return heap.joinTexts("", inner);
        const quoted = quoteTextParts(inner);
        return quoted === undefined
          ? JSON.stringify(heap.toConcrete(inner, "text that depends on the state"))
          : joinAll(quoted);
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

    const wrap = (start: string, parts: readonly JsValue[], end: string) => {
      const indent = gap.repeat(open.length);
      return parts.length === 0
        ? `${start}${end}`
        : gap === ""
          ? joinAll([start, ...separate(parts, ","), end])
          : joinAll([
              `${start}\n${indent}`,
              ...separate(parts, `,\n${indent}`),
              `\n${gap.repeat(open.length - 1)}${end}`,
            ]);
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
          return text === undefined
            ? []
            : [heap.joinTexts(`${JSON.stringify(key)}:${gap && " "}`, text)];
        }),
        "}",
      );

    return write(heap.createPlain([["", value]]), "");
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
      if (!(error instanceof SyntaxError)) throw error;
      throw heap.createHostError("SyntaxError", error.message);
    }
  };
  tools.addMethods(json, {
    parse: (_receiver, args) => {
      const value = texts.parseJson(args[0]) ?? tools.fromHost(parseText(heap.toText(args[0])));
      return isCallable(args[1]) ? revive(heap.createPlain([["", value]]), "", args[1]) : value;
    },
    stringify: (_receiver, args) => {
      const space = args[2];
      return stringify(
        args[0],
        args[1],
        typeof space === "number"
          ? " ".repeat(Math.max(0, Math.min(10, Math.trunc(space))))
          : typeof space === "string"
            ? space.slice(0, 10)
            : "",
      );
    },
  });
  heap.defineHidden(globals, "JSON", json);
};
