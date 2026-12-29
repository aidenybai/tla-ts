import type { Tools } from "./builtin-tools";
import type { Heap } from "./heap";
import { createIterator, getIteratorPrototype } from "./iteration";
import { createDataProperty, JsObject, type JsValue } from "./values";

const FLAGS = [
  "hasIndices",
  "global",
  "ignoreCase",
  "multiline",
  "dotAll",
  "unicode",
  "unicodeSets",
  "sticky",
] as const;

const PROTOCOL = [Symbol.replace, Symbol.match, Symbol.matchAll, Symbol.search, Symbol.split];

interface Match {
  text: string;
  start: number;
  /** What replace passes to a function after the match. */
  parts: readonly unknown[];
}

const getMatches = (text: string, pattern: RegExp | string, isEvery: boolean) => {
  const matches: Match[] = [];
  const add = (found: string, ...parts: unknown[]) => {
    const start = parts.find((part) => typeof part === "number");
    matches.push({ text: found, start: Number(start), parts });
    return "";
  };
  if (isEvery) text.replaceAll(pattern, add);
  else text.replace(pattern, add);
  return matches;
};

/** Adds RegExp, and String's methods that take one, which run the host's on text that the state doesn't change. */
export const addPatterns = (heap: Heap, tools: Tools) => {
  const createPattern = (source: string, flags: string) => {
    const pattern = heap.createObject("RegExp", heap.getPrototype("RegExp"));
    pattern.properties.set("lastIndex", {
      ...createDataProperty(0),
      isEnumerable: false,
      isConfigurable: false,
    });
    pattern.pattern = tools.runHost("RegExp", () => new RegExp(source, flags));
    return pattern;
  };

  const getPattern = (value: JsValue) => {
    if (value instanceof JsObject && value.pattern !== undefined) return value.pattern;
    throw heap.createError("TypeError", "a value is not a RegExp");
  };

  const requirePattern = (value: JsValue, name: string) => {
    if (value instanceof JsObject && value.pattern === undefined) {
      throw heap.refuse(`RegExp.prototype.${name} of an object that is not a RegExp`);
    }
    return getPattern(value);
  };

  const runPattern = <Result>(value: JsValue, run: (pattern: RegExp) => Result): Result => {
    const pattern = getPattern(value);
    if (heap.get(value, "exec") !== execute) throw heap.refuse("a RegExp with a replaced exec");
    const before = heap.toConcrete(
      heap.get(value, "lastIndex"),
      "a lastIndex that depends on the state",
    );
    pattern.lastIndex = Number(before);
    const result = tools.runHost("RegExp", () => run(pattern));
    if (pattern.lastIndex !== before) heap.set(value, "lastIndex", pattern.lastIndex);
    return result;
  };

  const createMatch = (match: RegExpMatchArray | null): JsValue => {
    if (match === null) return null;
    const array = heap.createArray(Array.from(match, tools.fromHost));
    array.properties.set("index", createDataProperty(match.index));
    array.properties.set("input", createDataProperty(match.input));
    array.properties.set("groups", createDataProperty(tools.fromHost(match.groups)));
    if (match.indices !== undefined) {
      const indices = heap.createArray(Array.from(match.indices, tools.fromHost));
      indices.properties.set("groups", createDataProperty(tools.fromHost(match.indices.groups)));
      array.properties.set("indices", createDataProperty(indices));
    }
    return array;
  };

  const constructor = tools.addConstructor(
    "RegExp",
    2,
    (_receiver, args, newTarget) => {
      if (newTarget !== undefined && newTarget !== constructor.constructor) {
        throw heap.refuse("a subclass of RegExp");
      }
      const source = args[0];
      const isPattern = source instanceof JsObject && source.pattern !== undefined;
      if (isPattern && newTarget === undefined && args[1] === undefined) return source;
      return createPattern(
        isPattern ? getPattern(source).source : source === undefined ? "" : heap.toText(source),
        args[1] === undefined ? (isPattern ? getPattern(source).flags : "") : heap.toText(args[1]),
      );
    },
    RegExp,
  );
  const prototype = constructor.prototype;
  tools.addAccessor(prototype, "source", (receiver) => requirePattern(receiver, "source").source);
  tools.addAccessor(prototype, "flags", (receiver) => requirePattern(receiver, "flags").flags);
  for (const flag of FLAGS) {
    tools.addAccessor(prototype, flag, (receiver) => requirePattern(receiver, flag)[flag]);
  }
  tools.addMethods(prototype, {
    exec: (receiver, args) => {
      const text = heap.toText(args[0]);
      return createMatch(runPattern(receiver, (pattern) => pattern.exec(text)));
    },
    test: (receiver, args) => {
      requirePattern(receiver, "test");
      const text = heap.toText(args[0]);
      return runPattern(receiver, (pattern) => pattern.test(text));
    },
    toString: (receiver: JsValue) => String(requirePattern(receiver, "toString")),
  });
  const execute = heap.get(prototype, "exec");

  const readPattern = (value: JsValue): JsObject | undefined => {
    if (!(value instanceof JsObject)) return undefined;
    if (value.pattern !== undefined) return value;
    if (PROTOCOL.some((symbol) => heap.get(value, symbol) !== undefined)) {
      throw heap.refuse("an object that takes the place of a RegExp");
    }
    return undefined;
  };

  const readText = (receiver: JsValue) => {
    if (receiver === undefined || receiver === null) {
      throw heap.createError("TypeError", `a method of String called on ${receiver}`);
    }
    return heap.toText(receiver);
  };

  const replace = (receiver: JsValue, args: readonly JsValue[], isEvery: boolean): JsValue => {
    const pattern = readPattern(args[0]);
    const text = readText(receiver);
    const searched = pattern === undefined ? heap.toText(args[0]) : "";
    const target = args[1];
    if (!(target instanceof JsObject && target.call !== undefined)) {
      const replacement = heap.toText(target);
      const run = (search: RegExp | string) =>
        isEvery ? text.replaceAll(search, replacement) : text.replace(search, replacement);
      return pattern === undefined ? run(searched) : runPattern(pattern, run);
    }
    const matches =
      pattern === undefined
        ? getMatches(text, searched, isEvery)
        : runPattern(pattern, (search) => getMatches(text, search, isEvery));
    let result = "";
    let end = 0;
    for (const match of matches) {
      const parts = [match.text, ...match.parts.map(tools.fromHost)];
      result += text.slice(end, match.start) + heap.toText(heap.call(target, undefined, parts));
      end = match.start + match.text.length;
    }
    return result + text.slice(end);
  };

  const matchIterator = getIteratorPrototype(heap, "".matchAll(/a/g));
  tools.addMethods(heap.getPrototype("String"), {
    replace: (receiver, args) => replace(receiver, args, false),
    replaceAll: (receiver, args) => replace(receiver, args, true),
    match: (receiver, args) => {
      const pattern =
        readPattern(args[0]) ??
        createPattern(args[0] === undefined ? "" : heap.toText(args[0]), "");
      const text = readText(receiver);
      return getPattern(pattern).global
        ? tools.fromHost(runPattern(pattern, (search) => text.match(search)))
        : createMatch(runPattern(pattern, (search) => text.match(search)));
    },
    matchAll: (receiver, args) => {
      const pattern =
        readPattern(args[0]) ??
        createPattern(args[0] === undefined ? "" : heap.toText(args[0]), "g");
      const text = readText(receiver);
      const matches = runPattern(pattern, (search) => [...text.matchAll(search)]);
      return createIterator(heap, matches.map(createMatch).values(), matchIterator);
    },
    search: (receiver, args) => {
      const pattern =
        readPattern(args[0]) ??
        createPattern(args[0] === undefined ? "" : heap.toText(args[0]), "");
      const text = readText(receiver);
      return runPattern(pattern, (search) => text.search(search));
    },
    split: (receiver, args) => {
      const pattern = readPattern(args[0]);
      const text = readText(receiver);
      const limit =
        args[1] === undefined
          ? undefined
          : Number(heap.toText(heap.toPrimitive(args[1], "number"))) >>> 0;
      if (pattern !== undefined) {
        return tools.fromHost(runPattern(pattern, (search) => text.split(search, limit)));
      }
      return args[0] === undefined
        ? heap.createArray(limit === 0 ? [] : [text])
        : tools.fromHost(text.split(heap.toText(args[0]), limit));
    },
  });

  return createPattern;
};
