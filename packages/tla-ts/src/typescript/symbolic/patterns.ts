import { getPresent } from "../../get-present";
import { getRelation } from "./arithmetic";
import type { Tools } from "./builtin-tools";
import { listNothing, type Heap } from "./heap";
import { addIterator } from "./iteration";
import { UNKNOWN_TEXT } from "./text-parts";
import {
  createDataProperty,
  Impossible,
  isMaybeBuiltin,
  isUnknown,
  JsObject,
  Symbolic,
  type JsValue,
  type Key,
} from "./values";

const FLAGS = [
  { name: "hasIndices", letter: "d" },
  { name: "global", letter: "g" },
  { name: "ignoreCase", letter: "i" },
  { name: "multiline", letter: "m" },
  { name: "dotAll", letter: "s" },
  { name: "unicode", letter: "u" },
  { name: "unicodeSets", letter: "v" },
  { name: "sticky", letter: "y" },
] as const;

const FLAG_KEYS = ["flags", ...FLAGS.map((flag) => flag.name)];

type PatternSymbol = "match" | "matchAll" | "replace" | "search" | "split";

interface Match {
  text: string;
  start: number;
  /** What replace passes to a function after the match. */
  parts: readonly unknown[];
}

const getMatches = (text: string, pattern: RegExp | string, options: { isEvery: boolean }) => {
  const matches: Match[] = [];
  const add = (found: string, ...parts: unknown[]) => {
    const start = parts.find((part) => typeof part === "number");
    matches.push({ text: found, start: Number(start), parts });
    return "";
  };
  if (options.isEvery) text.replaceAll(pattern, add);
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
    if (isMaybeBuiltin(value)) throw heap.refuse("whether an object from a caller is a RegExp");
    throw heap.createError("TypeError", "a value is not a RegExp");
  };

  const requireSource = (value: JsValue) => {
    const object = tools.requireObject(value);
    tools.requireComplete(object.pattern === undefined ? object : object.prototype);
    return object;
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

  const getFollowed = (value: JsValue) => {
    const text = heap.getText(value);
    if (!(text instanceof Symbolic) || isUnknown(text)) return undefined;
    heap.followText(text);
    return text;
  };

  const askMatch = (value: JsValue, text: Symbolic) => {
    const pattern = getPattern(value);
    if (pattern.sticky) throw heap.refuseValue(UNKNOWN_TEXT);
    runPattern(value, () => undefined);
    const start = pattern.flags === "" ? /^\^([\w ]+)$/.exec(pattern.source)?.[1] : undefined;
    if (start !== undefined) return getPresent(tools.texts.calls.get("startsWith"))(text, [start]);
    if (/^\w+$/.test(pattern.source) && pattern.flags.replace("g", "") === "") {
      return getPresent(tools.texts.calls.get("includes"))(text, [pattern.source]);
    }
    const label = JSON.stringify([pattern.source, pattern.flags.replace("g", ""), text.value.text]);
    return heap.getUnknown(`a match of ${label}`, "isMatch");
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
      const given = args[0];
      const isPattern = given instanceof JsObject && tools.isPattern(given);
      if (
        isPattern &&
        newTarget === undefined &&
        args[1] === undefined &&
        heap.test(heap.equals(heap.get(given, "constructor"), constructor.constructor))
      ) {
        return given;
      }
      const known = given instanceof JsObject ? given.pattern : undefined;
      const source = known?.source ?? (isPattern ? heap.get(given, "source") : given);
      const givenFlags = known?.flags ?? (isPattern ? heap.get(given, "flags") : undefined);
      const flags = args[1] === undefined ? givenFlags : args[1];
      const madePrototype = newTarget && tools.getNewPrototype(newTarget, "RegExp");
      const made = createPattern(
        source === undefined ? "" : heap.toText(source),
        flags === undefined ? "" : heap.toText(flags),
      );
      if (madePrototype !== undefined) made.prototype = madePrototype;
      return made;
    },
    RegExp,
  );
  const prototype = constructor.prototype;
  tools.addAccessor(prototype, "source", (receiver) =>
    receiver === prototype ? "(?:)" : getPattern(receiver).source,
  );
  tools.addAccessor(prototype, "flags", (receiver) => {
    const object = requireSource(receiver);
    let letters = "";
    for (const flag of FLAGS) {
      if (heap.test(heap.readTruth(heap.get(object, flag.name)))) letters += flag.letter;
    }
    return letters;
  });
  for (const flag of FLAGS) {
    tools.addAccessor(prototype, flag.name, (receiver) =>
      receiver === prototype ? undefined : getPattern(receiver)[flag.name],
    );
  }
  tools.addMethods(prototype, {
    exec: (receiver, args) => {
      getPattern(receiver);
      const text = heap.toText(args[0]);
      return createMatch(runPattern(receiver, (pattern) => pattern.exec(text)));
    },
    test: (receiver, args) => {
      const object = tools.requireObject(receiver);
      const followed = object.pattern?.global === false ? getFollowed(args[0]) : undefined;
      if (followed !== undefined) return askMatch(object, followed);
      const text = heap.toText(args[0]);
      const run = heap.get(object, "exec");
      if (object.pattern === undefined && run !== undefined && run !== execute) {
        throw heap.refuse("RegExp.prototype.test of an object that is not a RegExp");
      }
      return runPattern(object, (pattern) => pattern.test(text));
    },
    toString: (receiver: JsValue) => {
      const object = requireSource(receiver);
      const source = heap.toText(heap.get(object, "source"));
      return `/${source}/${heap.toText(heap.get(object, "flags"))}`;
    },
  });
  const execute = heap.get(prototype, "exec");

  const getSpecies = (value: JsObject): JsValue => {
    const maker = heap.get(value, "constructor");
    if (maker === undefined) return constructor.constructor;
    heap.requireDescribed(maker);
    if (!(maker instanceof JsObject)) {
      throw heap.createError("TypeError", "The .constructor property is not an object");
    }
    return heap.get(maker, Symbol.species) ?? constructor.constructor;
  };

  const copyPattern = (value: JsObject, added: string) => {
    const species = getSpecies(value);
    const flags = heap.toText(heap.get(value, "flags"));
    const wanted = flags.includes(added) ? flags : flags + added;
    const copy = heap.construct(species, [value, wanted]);
    const hasFlags =
      copy instanceof JsObject &&
      copy.pattern !== undefined &&
      [...copy.pattern.flags].sort().join("") === [...wanted].sort().join("");
    if (hasFlags) return copy;
    throw heap.refuse("a RegExp with a constructor of its own");
  };

  const isReplaced = (value: JsObject, key: Key) => {
    let holder: JsObject | null = value;
    while (holder !== null && holder !== prototype && !holder.properties.has(key)) {
      holder = holder.prototype;
    }
    return holder !== prototype;
  };

  const callPatternMethod = (
    symbol: PatternSymbol,
    args: readonly JsValue[],
    run: (pattern: JsObject | undefined) => JsValue,
  ): JsValue => {
    const value = args[1];
    if (!(value instanceof JsObject)) return run(undefined);
    const method = heap.get(value, Symbol[symbol]);
    if (method === undefined || method === null) return run(undefined);
    if (
      value.pattern === undefined ||
      !(method instanceof JsObject) ||
      method.host !== RegExp.prototype[Symbol[symbol]]
    ) {
      return heap.call(method, value, [args[0], ...args.slice(2)]);
    }
    if (
      (symbol === "match" || symbol === "replace") &&
      FLAG_KEYS.some((key) => isReplaced(value, key))
    ) {
      throw heap.refuse("a RegExp with flags of its own");
    }
    return run(value);
  };

  const requireGlobal = (value: JsValue, name: string) => {
    if (!(value instanceof JsObject) || !tools.isPattern(value)) return;
    const flags = heap.get(value, "flags");
    if (flags === undefined || flags === null || !heap.toText(flags).includes("g")) {
      throw heap.createError("TypeError", `${name} must be called with a global RegExp`);
    }
  };

  const requireText = (receiver: JsValue) => {
    if (receiver === undefined || receiver === null) {
      throw heap.createError("TypeError", `a method of String called on ${receiver}`);
    }
  };

  const replaceFollowed = (
    text: Symbolic,
    pattern: JsObject | undefined,
    args: readonly JsValue[],
    options: { isEvery: boolean },
  ) => {
    if (pattern === undefined) {
      const call = tools.texts.calls.get(options.isEvery ? "replaceAll" : "replace");
      return getPresent(call)(text, args);
    }
    const written = heap.getText(args[1]);
    const isMatch = heap.test(askMatch(pattern, text));
    runPattern(pattern, (search) => "".replace(search, ""));
    if (!isMatch) return text;
    const known = getPattern(pattern);
    const label = [text, String(known), written].map(heap.getLabel);
    return heap.createText(`of replace ${JSON.stringify(label)}`, "STRING");
  };

  const replace = (
    receiver: JsValue,
    args: readonly JsValue[],
    options: { isEvery: boolean },
  ): JsValue => {
    requireText(receiver);
    if (options.isEvery) requireGlobal(args[0], "replaceAll");
    return callPatternMethod("replace", [receiver, args[0], args[1]], (pattern) => {
      const isCalling = args[1] instanceof JsObject && args[1].call !== undefined;
      const followed = isCalling ? undefined : getFollowed(receiver);
      if (followed !== undefined) return replaceFollowed(followed, pattern, args, options);
      const text = heap.toText(receiver);
      const searched = pattern === undefined ? heap.toText(args[0]) : "";
      const target = args[1];
      if (!(target instanceof JsObject && target.call !== undefined)) {
        const replacement = heap.toText(target);
        if (pattern !== undefined) {
          return runPattern(pattern, (search) => text.replace(search, replacement));
        }
        return options.isEvery
          ? text.replaceAll(searched, replacement)
          : text.replace(searched, replacement);
      }
      const matches =
        pattern === undefined
          ? getMatches(text, searched, options)
          : runPattern(pattern, (search) => getMatches(text, search, { isEvery: false }));
      let result = "";
      let end = 0;
      for (const match of matches) {
        const parts = [match.text, ...match.parts.map(tools.fromHost)];
        result += text.slice(end, match.start) + heap.toText(heap.call(target, undefined, parts));
        end = match.start + match.text.length;
      }
      return result + text.slice(end);
    });
  };

  const createSearch = (value: JsValue, flags: string) =>
    createPattern(value === undefined ? "" : heap.toText(value), flags);

  const createMatchIterator = addIterator(heap, "".matchAll(/a/g));
  tools.addMethods(heap.getPrototype("String"), {
    replace: (receiver, args) => replace(receiver, args, { isEvery: false }),
    replaceAll: (receiver, args) => replace(receiver, args, { isEvery: true }),
    match: (receiver, args) => {
      requireText(receiver);
      return callPatternMethod("match", [receiver, args[0]], (known) => {
        const pattern = known ?? createSearch(args[0], "");
        const text = heap.toText(receiver);
        return getPattern(pattern).global
          ? tools.fromHost(runPattern(pattern, (search) => text.match(search)))
          : createMatch(runPattern(pattern, (search) => text.match(search)));
      });
    },
    matchAll: (receiver, args) => {
      requireText(receiver);
      requireGlobal(args[0], "matchAll");
      return callPatternMethod("matchAll", [receiver, args[0]], (known) => {
        const pattern = known ?? createSearch(args[0], "g");
        const text = heap.toText(receiver);
        const copy = copyPattern(pattern, "");
        heap.set(copy, "lastIndex", tools.toCount(heap.get(pattern, "lastIndex"), 0));
        const matches = runPattern(copy, (search) => [...search[Symbol.matchAll](text)]);
        return createMatchIterator(matches.map(createMatch).values(), listNothing);
      });
    },
    search: (receiver, args) => {
      requireText(receiver);
      return callPatternMethod("search", [receiver, args[0]], (known) => {
        const pattern = known ?? createSearch(args[0], "");
        const followed = getFollowed(receiver);
        if (followed !== undefined) {
          const source = getPattern(pattern).source;
          if (!heap.test(askMatch(pattern, followed))) return -1;
          if (/^\w+$/.test(source) && getPattern(pattern).flags === "") {
            return getPresent(tools.texts.calls.get("indexOf"))(followed, [source]);
          }
          const label = JSON.stringify([String(getPattern(pattern)), followed.value.text]);
          const index = getPresent(heap.createUnknownCount)(`a search of ${label}`, Infinity);
          const length = heap.get(followed, "length");
          if (heap.test(getRelation(">", index, length, heap.node))) throw new Impossible();
          return index;
        }
        const text = heap.toText(receiver);
        return runPattern(pattern, (search) => text.search(search));
      });
    },
    split: (receiver, args) => {
      requireText(receiver);
      return callPatternMethod("split", [receiver, args[0], args[1]], (pattern) => {
        const followed = pattern === undefined ? getFollowed(receiver) : undefined;
        if (followed !== undefined) {
          return getPresent(tools.texts.calls.get("split"))(followed, args);
        }
        const text = heap.toText(receiver);
        const splitter = pattern && copyPattern(pattern, "y");
        const limit =
          args[1] === undefined
            ? undefined
            : heap.toKnownNumber(args[1], "a limit that depends on the state") >>> 0;
        if (splitter !== undefined) {
          return tools.fromHost(runPattern(splitter, (search) => text.split(search, limit)));
        }
        return args[0] === undefined
          ? heap.createArray(limit === 0 ? [] : [text])
          : tools.fromHost(text.split(heap.toText(args[0]), limit));
      });
    },
  });

  return createPattern;
};
