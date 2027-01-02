import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import ts from "@typescript/typescript6";
import { describe, expect, it } from "vite-plus/test";
import { desugar } from "../../src/contracts/desugar";
import { TlaTypeScriptError } from "../../src/errors";
import { simple } from "../../src/typescript/proof-values";
import { createGlobals } from "../../src/typescript/symbolic/builtins";
import { createHeap } from "../../src/typescript/symbolic/heap";
import { createInterpreter } from "../../src/typescript/symbolic/interpreter";
import { compileSymbolicProofSpec } from "../../src/typescript/symbolic/proof";
import { JsObject, Symbolic } from "../../src/typescript/symbolic/values";

interface BuiltIn {
  path: string;
  owner: string;
  kind: "accessor" | "method" | "constructor" | "function";
}

interface NamedItem {
  name: number;
}

const SHOW = `(value) => {
  const show = (part, depth) => {
    if (depth > 3) return "deep";
    if (part === null) return "null";
    if (typeof part === "string") return "'" + part + "'";
    if (typeof part === "number") return Object.is(part, -0) ? "-0" : String(part);
    if (typeof part === "boolean" || typeof part === "bigint") return typeof part + " " + String(part);
    if (typeof part === "symbol") return String(part);
    if (typeof part !== "object") return typeof part;
    if (Array.isArray(part)) {
      let text = "[";
      for (let index = 0; index < part.length; index += 1) {
        text += (index in part ? show(part[index], depth + 1) : "hole") + ",";
      }
      return text + "]";
    }
    if (part instanceof Map || part instanceof Set) return "entries " + show([...part], depth + 1);
    if (part instanceof Date) return "date " + String(part.getTime());
    if (part instanceof RegExp) return "pattern " + part.source + " " + part.flags;
    if (ArrayBuffer.isView(part)) return "typed " + show(Array.from(part), depth + 1);
    if (part instanceof Error) return "error " + part.name + " " + part.message;
    if (part instanceof TextEncoder) return "encoder";
    if (part instanceof URL) return "address " + part.href;
    if (typeof part.next === "function") return "iterator " + show([...part], depth + 1);
    let text = "{";
    for (const key of Object.keys(part)) text += key + ":" + show(part[key], depth + 1) + ",";
    return text + "}";
  };
  return show(value, 0);
}`;

const COMPARE = "((left, right) => left > right)";
const READ_THIS = "(function () { return this === 1; })";
const ARGUMENTS = [
  "undefined",
  "null",
  "-1",
  "0",
  "1",
  "2.5",
  "99",
  "NaN",
  '"a"',
  '"max"',
  "true",
  "[1]",
  "[[1, 2]]",
  "{ max: 1 }",
  "/a/g",
  "new Date(1)",
  '{ valueOf: () => 1, toString: () => "a" }',
  COMPARE,
  READ_THIS,
];
const FIRST_ARGUMENTS = ["undefined", "1", '"a"', "[1, 2]", "{ max: 1 }", COMPARE, READ_THIS];
const OTHER_ARGUMENTS = ["undefined", "-1", "0", "1", "99", "NaN", '"b"', "[1]", COMPARE];

const RECEIVERS = new Map([
  ["Array", ["[3, 1, 2, 1]", "[1, NaN, undefined]", "[]", "[1, , 2]", "[[1, [2]], 3]"]],
  ["String", ['"abca"', '""']],
  ["Number", ["(5)", "(-2.5)"]],
  ["Boolean", ["true"]],
  ["BigInt", ["5n"]],
  ["Symbol", ['Symbol("a")']],
  ["RegExp", ["/a/g", "/b/"]],
  ["Int8Array", ["new Int8Array([3, 1, 2, 1])", "new Int8Array(0)"]],
  ["BigUint64Array)", ["new Int8Array([3, 1, 2, 1])", "new Int8Array(0)"]],
  ["TextEncoder", ["new TextEncoder()"]],
  ["Date", ["new Date(0)"]],
  ["Error", ['new TypeError("a")']],
  ["Map", ["new Map()", 'new Map([[1, 2], ["a", 3]])']],
  ["Set", ["new Set()", 'new Set([1, "a"])']],
  ["WeakMap", ["new WeakMap()"]],
  ["WeakSet", ["new WeakSet()"]],
  ["URL", ['new URL("https://a:b@c.d:1/e?f#g")']],
  ["Object", ["({ a: 1 })", "Object.create({ a: 1 })"]],
  ["Function", ["((left, right) => right)", "Math.max"]],
]);
const FOREIGN_RECEIVERS = [
  "undefined",
  "null",
  "1",
  '"ab"',
  "{ length: 2, 0: 5, 1: 4 }",
  "{}",
  "[2, 1]",
  '"\\u{1F600}a"',
];

const READ_ONLY = 'Object.defineProperty({}, "a", { value: 1 })';
const SPECIAL_ARGUMENTS = new Map([
  ["Object.prototype.__lookupGetter__", [['"__proto__"']]],
  ["Object.prototype.__lookupSetter__", [['"__proto__"']]],
  ["Object.defineProperty", [["{}", '"a"', "{ value: 1, enumerable: true }"]]],
  ["Reflect.defineProperty", [[READ_ONLY, '"a"', "{ value: 2 }"]]],
  ["Reflect.deleteProperty", [[READ_ONLY, '"a"']]],
  ["Reflect.set", [[READ_ONLY, '"a"', "1"]]],
  ["Reflect.apply", [["Math.max", "undefined", "[1, 2]"]]],
  ["String.raw", [['{ raw: ["a", "b"] }', "1"]]],
  ["URL", [['"https://a.b/c"'], ['"c"', '"https://a.b"']]],
  ["URL.canParse", [['"https://a.b/c"'], ['"c"', '"https://a.b"']]],
  ["URL.prototype.protocol", [['"http"']]],
  ["TextEncoder.prototype.encodeInto", [['"ab"', "new Uint8Array(2)"]]],
  [
    "RegExp",
    [
      ["/a/g", "null"],
      ['Object.defineProperty(/a/, "global", { value: true })'],
      ['Object.defineProperty(/a/, "flags", { value: "g" })', "undefined"],
    ],
  ],
  ["String.prototype.replace", [['Object.defineProperty(/a/g, "flags", { value: "" })', '"b"']]],
  ["Buffer.concat", [['[Buffer.from("a")]']]],
  ["Buffer.byteLength", [['"abcd"', '"hex"']]],
  ["Buffer.compare", [['Buffer.from("a")', 'Buffer.from("b")']]],
]);

const UNCOMPARED = new Map([
  ["console.createTask", "Vitest replaces Node's console"],
  ["performance.now", "gives the time"],
  ["Date.now", "gives the time"],
  ["Math.random", "depends on chance"],
  ["crypto.randomUUID", "depends on chance"],
  ["TextEncoder.prototype.encode", "refused, since Node makes the bytes"],
  ["BigUint64Array.of", "refused, like every list of BigInts"],
  ["BigUint64Array.from", "refused, like every list of BigInts"],
]);

const runInNode = (code: string): unknown => Function(`"use strict"; return (${code});`)();

const createCall = (show: string, code: string) =>
  `"use strict"; try { return ${show}(${code}); } catch (error) { return "throws " + error.name; }`;

const showInNode = runInNode(SHOW);

const callInNode = (code: string) => String(Function("show", createCall("show", code))(showInNode));

const createRealm = () => {
  const heap = createHeap(
    ts.createSourceFile("spec.ts", "", ts.ScriptTarget.Latest, false),
    () => false,
    (_fact, name) => new Symbolic("boolean", simple(name)),
    (path) => path,
    () => undefined,
    () => undefined,
    { count: () => 0, getPath: () => "", listSince: () => [] },
    () => assert.fail("a built-in asked for another run"),
    () => assert.fail("a built-in waits for another function"),
  );
  const realm = createGlobals(heap, undefined, (texts) => interpreter.compileFunction(texts));
  const interpreter = createInterpreter(heap, realm, ts.createProgram([], {}).getTypeChecker());
  heap.settleBuiltins();
  const show = heap.call(interpreter.compileFunction([`return ${SHOW};`]), undefined, []);

  const call = (code: string) => {
    try {
      const run = interpreter.compileFunction(["show", createCall("show", code)]);
      const shown = heap.call(run, undefined, [show]);
      return typeof shown === "string" ? shown : undefined;
    } catch (error) {
      if (error instanceof TlaTypeScriptError) return undefined;
      throw error;
    }
  };

  const readHosted = (object: JsObject, name: string) => {
    try {
      return heap.get(object, name);
    } catch (error) {
      if (error instanceof TlaTypeScriptError) return undefined;
      throw error;
    }
  };

  const listBuiltIns = () => {
    const found = new Map<JsObject, BuiltIn>();
    const visited = new Set<JsObject>();
    const pending: [JsObject, string][] = [[realm.globals, "globalThis"]];
    const inherited: [JsObject, string][] = [];
    for (const name of Object.getOwnPropertyNames(globalThis)) {
      if (realm.globals.properties.has(name)) continue;
      const value = readHosted(realm.globals, name);
      if (value instanceof JsObject) pending.push([value, `globalThis.${name}`]);
    }
    while (pending.length + inherited.length > 0) {
      const next = pending.shift() ?? inherited.shift();
      if (next === undefined) break;
      const object = next[0];
      const owner = next[1];
      if (visited.has(object)) continue;
      visited.add(object);
      const made = object.call === undefined ? undefined : readHosted(object, "prototype");
      if (made instanceof JsObject) pending.push([made, `${owner}.prototype`]);
      const isPrototype = /prototype\)?$/.test(owner);
      for (const [key, property] of object.properties) {
        const path = typeof key === "symbol" ? `${owner}[${key.description}]` : `${owner}.${key}`;
        const values =
          property.kind === "accessor" ? [property.get, property.set] : [property.value];
        for (const value of values) {
          if (!(value instanceof JsObject)) continue;
          pending.push([value, path]);
          if (value.call === undefined || found.has(value)) continue;
          const isConstructor = value.properties.has("prototype");
          const kind =
            property.kind === "accessor"
              ? "accessor"
              : isConstructor
                ? "constructor"
                : isPrototype
                  ? "method"
                  : "function";
          found.set(value, { path, owner, kind });
        }
      }
      const prototype = heap.getPrototypeOf(object);
      if (prototype !== null && object !== realm.globals)
        inherited.push([prototype, `Object.getPrototypeOf(${owner})`]);
    }
    return [...found.values()];
  };
  return { call, listBuiltIns };
};

const realm = createRealm();

const listCalls = (builtIn: BuiltIn, list: readonly string[]) => {
  const text = list.join(", ");
  if (builtIn.kind === "function") return [`${builtIn.path}(${text})`];
  if (builtIn.kind === "constructor")
    return [`new ${builtIn.path}(${text})`, `${builtIn.path}(${text})`];
  const key = builtIn.path.slice(builtIn.owner.length);
  const receivers =
    [...RECEIVERS].find((entry) => builtIn.owner.includes(`.${entry[0]}.`))?.[1] ?? [];
  if (builtIn.kind === "accessor") {
    return list.length === 0
      ? [...receivers, ...FOREIGN_RECEIVERS].map(
          (receiver) => `Reflect.get(${builtIn.owner}, "${key.slice(1)}", ${receiver})`,
        )
      : list.length === 1
        ? receivers.map(
            (receiver) =>
              `((target) => { target${key} = ${text}; return target${key}; })(${receiver})`,
          )
        : [];
  }
  return [
    ...receivers.map(
      (receiver) =>
        `((target) => { const given = target${key}(${text}); return [given, target]; })(${receiver})`,
    ),
    ...(list.length < 2 ? FOREIGN_RECEIVERS : []).map(
      (receiver) => `${builtIn.path}.call(${[receiver, ...list].join(", ")})`,
    ),
  ];
};

/** The positions, from 1, of the arguments that Node looks into. */
const listRead = (builtIn: BuiltIn) => {
  const read = new Set<number>();
  for (let position = 1; position <= 4; position += 1) {
    const probe = new Proxy(() => undefined, {
      get: (target, key, receiver) => {
        read.add(position);
        return Reflect.get(target, key, receiver);
      },
      apply: () => {
        read.add(position);
        return undefined;
      },
    });
    for (const first of FIRST_ARGUMENTS) {
      const list = [first, "1", "1"].slice(0, position - 1);
      for (const code of listCalls(builtIn, [...list, "probe"])) {
        try {
          Function("probe", `"use strict"; ${code};`)(probe);
        } catch (error) {
          if (!(error instanceof Error)) throw error;
        }
      }
    }
  }
  return [...read];
};

const LISTS: string[][] = [
  [],
  ...ARGUMENTS.map((first) => [first]),
  ...FIRST_ARGUMENTS.flatMap((first) => [
    ...OTHER_ARGUMENTS.map((second) => [first, second]),
    ...["-1", "0", "2", '"b"'].map((third) => [first, "1", third]),
  ]),
];

const getName = (builtIn: BuiltIn) =>
  builtIn.path.replace(/globalThis\.|Object\.getPrototypeOf\(|\)/g, "");

const compareCalls = (builtIn: BuiltIn) => {
  const differences: string[] = [];
  const compared = new Set<number>();
  const seen = new Set<number>();
  if (builtIn.kind !== "accessor") {
    for (const code of [`${builtIn.path}.length`, `${builtIn.path}.name`]) {
      const found = realm.call(code);
      const expected = callInNode(code);
      if (found !== undefined && found !== expected) {
        differences.push(`${code}: Node ${expected}, tla-ts ${found}`);
      }
    }
  }
  for (const list of [...LISTS, ...(SPECIAL_ARGUMENTS.get(getName(builtIn)) ?? [])]) {
    const calls = listCalls(builtIn, list).map((code) => ({
      code,
      found: realm.call(code),
      expected: callInNode(code),
    }));
    for (const call of calls) {
      if (call.found === undefined || call.found === call.expected) continue;
      differences.push(`${call.code}: Node ${call.expected}, tla-ts ${call.found}`);
    }
    if (calls.some((call) => call.found !== undefined)) compared.add(list.length);
    for (let position = 1; position <= list.length; position += 1) {
      if (seen.has(position)) continue;
      const others = listCalls(
        builtIn,
        position === list.length
          ? list.slice(0, -1)
          : list.map((text, index) => (index === position - 1 ? "undefined" : text)),
      );
      const isSeen = calls.some(
        (call, index) =>
          call.found !== undefined &&
          others[index] !== undefined &&
          callInNode(others[index]) !== call.expected,
      );
      if (isSeen) seen.add(position);
    }
  }
  return { differences, compared, seen };
};

const CHANGES = [
  "target[0] = 10",
  "target[2] = 10",
  "target.push(9)",
  "target.pop()",
  "target.shift()",
  "target.length = 0",
  "delete target[1]",
  "target.add(5)",
  "target.set(5, 6)",
  "target.delete(3)",
  "target.clear()",
];
const RESULTS = ["false", "[first]", "second"];
const CHANGED_LISTS = ["[1, 2, 3]", "[1, , 3]", "new Int8Array([1, 2, 3])"];
const CHANGED_SOURCES = [...CHANGED_LISTS, "new Set([1, 2, 3])", "{ length: 3, 0: 1, 1: 2, 2: 3 }"];
const CHANGED_ENTRIES = ["new Map([[1, 2], [3, 4], [5, 6]])", "new Set([1, 3, 5])"];

const createChangingCall = (target: string, call: string, change: string, result: string) => `(
  (target) => {
    const seen = [];
    let count = 0;
    const change = (first, second, third) => {
      count += 1;
      seen.push(...[first, second, third].filter((part) => typeof part !== "object"));
      if (count < 3) try { ${change}; } catch { seen.push("no change"); }
      return ${result};
    };
    let given;
    try { given = ${call}; } catch (error) { given = "throws " + error.name; }
    return [given, seen, target];
  }
)(${target})`;

const listChangedTargets = (builtIn: BuiltIn) =>
  builtIn.kind !== "method"
    ? CHANGED_SOURCES
    : /(Map|Set)\.prototype$/.test(builtIn.owner)
      ? CHANGED_ENTRIES
      : CHANGED_LISTS;

const isCallingArgument = (builtIn: BuiltIn) => {
  let isCalled = false;
  const probe = () => {
    isCalled = true;
    return 0;
  };
  for (const target of listChangedTargets(builtIn)) {
    const call =
      builtIn.kind === "method"
        ? `${builtIn.path}.call(${target}, probe)`
        : `${builtIn.path}(${target}, probe)`;
    try {
      Function("probe", `"use strict"; ${call};`)(probe);
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
    }
  }
  return isCalled;
};

const listChangingCalls = (builtIn: BuiltIn) => {
  const key = builtIn.path.slice(builtIn.owner.length);
  const isMethod = builtIn.kind === "method";
  const calls = isMethod
    ? [`target${key}(change)`, ...(key.startsWith(".reduce") ? [`target${key}(change, 0)`] : [])]
    : [`${builtIn.path}(target, change)`];
  return listChangedTargets(builtIn).flatMap((target) =>
    calls.flatMap((call) =>
      CHANGES.flatMap((change) =>
        RESULTS.map((result) => createChangingCall(target, call, change, result)),
      ),
    ),
  );
};

const PATTERN_SYMBOLS = ["match", "matchAll", "replace", "search", "split"];
const SYMBOL_VALUES = ["undefined", "null", "false", "true", "() => 7"];
const SEARCHED = ["/a/", "/a/g", '{ toString: () => "a" }'];

const createReadCall = (searched: string, call: string) => `((log) => {
  const read = (name, value) => ({ get: () => { log.push(name); return value; }, configurable: true });
  const searched = Object.defineProperties(${searched}, {
    ${PATTERN_SYMBOLS.map((name) => `[Symbol.${name}]: read("${name}"),`).join(" ")}
    [Symbol.toPrimitive]: read("toPrimitive"),
    flags: read("flags", "g"),
    toString: read("toString", () => "a"),
    valueOf: read("valueOf", () => 1),
  });
  let given;
  try { given = ${call}; } catch (error) { given = "throws " + error.name; }
  return [given, log.join(" ")];
})([])`;

const listSearchCalls = (builtIn: BuiltIn) =>
  (builtIn.kind === "method"
    ? [
        `"abca"${builtIn.path.slice(builtIn.owner.length)}(searched, "b")`,
        `"abca"${builtIn.path.slice(builtIn.owner.length)}(searched, () => 5)`,
        `${builtIn.path}.call(null, searched)`,
      ]
    : [`${builtIn.path}(searched)`, `new ${builtIn.path}(searched, "g")`]
  ).flatMap((call) => [
    ...SEARCHED.map((searched) => createReadCall(searched, call)),
    ...SEARCHED.flatMap((searched) =>
      PATTERN_SYMBOLS.flatMap((name) =>
        SYMBOL_VALUES.map(
          (value) =>
            `((searched) => { searched[Symbol.${name}] = ${value}; return ${call}; })(${searched})`,
        ),
      ),
    ),
  ]);

const compareCodes = (codes: readonly string[]) => {
  const differences: string[] = [];
  let count = 0;
  for (const code of codes) {
    const found = realm.call(code);
    if (found === undefined) continue;
    count += 1;
    const expected = callInNode(code);
    if (found !== expected) differences.push(`${code}: Node ${expected}, tla-ts ${found}`);
  }
  return { count, differences };
};

const HIDDEN_PROTOTYPES = [
  "[].values()",
  "new Map().values()",
  "new Set().values()",
  '""[Symbol.iterator]()',
  '"".matchAll(/a/g)',
  "(function* () {})()",
  "(function* () {})",
  "(async () => {})",
  "(async function* () {})",
  "(async function* () {})()",
  "Int8Array",
  "Int8Array.prototype",
].map((code) => `Object.getPrototypeOf(${code})`);

const listStandardGlobals = (): string[] =>
  runInNewContext("Object.getOwnPropertyNames(globalThis)");

const isObject = (value: unknown) =>
  typeof value === "function" || (typeof value === "object" && value !== null);

const listNodeObjects = () =>
  [
    ...listStandardGlobals().flatMap((name) => [name, `${name}.prototype`]),
    ...HIDDEN_PROTOTYPES,
  ].filter((code) => isObject(runInNode(`(() => { try { return ${code}; } catch {} })()`)));

const listNodeKeys = (code: string) =>
  (code === "globalThis" ? listStandardGlobals() : Reflect.ownKeys(Object(runInNode(code)))).map(
    (key) => (typeof key === "symbol" ? (key.description ?? "") : JSON.stringify(key)),
  );

describe("built-in functions", () => {
  it.each(listNodeObjects())("%s has the members that Node's has", (code) => {
    const differences = listNodeKeys(code).flatMap((key) =>
      [`typeof (${code})[${key}]`, `${key} in ${code}`].flatMap((read) => {
        const found = realm.call(read);
        const expected = callInNode(read);
        return found === undefined || found === expected
          ? []
          : [`${read}: Node ${expected}, tla-ts ${found}`];
      }),
    );
    expect(differences).toEqual([]);
  });

  it.each(
    realm
      .listBuiltIns()
      .filter(
        (builtIn) =>
          !UNCOMPARED.has(getName(builtIn)) && !builtIn.owner.endsWith("Buffer.prototype"),
      )
      .map((builtIn): [string, BuiltIn] => [builtIn.path, builtIn]),
  )("%s gives what Node gives", (_path, builtIn) => {
    const result = compareCalls(builtIn);
    const ignored = listRead(builtIn).filter(
      (position) => result.compared.has(position) && !result.seen.has(position),
    );
    expect(result.differences).toEqual([]);
    expect(ignored).toEqual([]);
    expect(result.compared.size).toBeGreaterThan(0);
  });

  it.each(
    realm
      .listBuiltIns()
      .filter(
        (builtIn) =>
          /\b(Array|Map|Set|BigUint64Array\))(\.prototype)?$/.test(builtIn.owner) &&
          (builtIn.kind === "method" || builtIn.kind === "function") &&
          isCallingArgument(builtIn),
      )
      .map((builtIn): [string, BuiltIn] => [builtIn.path, builtIn]),
  )("%s gives what Node gives when a callback changes the list", (_path, builtIn) => {
    const result = compareCodes(listChangingCalls(builtIn));
    expect(result.differences).toEqual([]);
    expect(result.count).toBeGreaterThan(0);
  });

  it.each(
    realm
      .listBuiltIns()
      .filter(
        (builtIn) =>
          (builtIn.kind === "method" && builtIn.owner === "globalThis.String.prototype") ||
          builtIn.path === "globalThis.RegExp",
      )
      .map((builtIn): [string, BuiltIn] => [builtIn.path, builtIn]),
  )("%s reads the symbols of an argument that Node reads", (_path, builtIn) => {
    const result = compareCodes(listSearchCalls(builtIn));
    expect(result.differences).toEqual([]);
    expect(result.count).toBeGreaterThan(0);
  });

  const compileClaim = (claim: string) =>
    compileSymbolicProofSpec({
      source: `const { createHash } = process.getBuiltinModule("node:crypto");
const { channel } = process.getBuiltinModule("node:diagnostics_channel");
void [createHash, channel];
const items = [1, 2, 1];
let count = 0;
export const add = () => {
  count = Math.min(count + 1, 2);
};
export const isRight = () => ${claim} && count < 3;
`,
      fileName: "spec.ts",
    }).source;

  it.each([
    ["items.includes(2, 1)", "!items.includes(2, 1)"],
    ["items.includes(1, 1)", "!items.includes(1, 1)"],
    ["!items.includes(2, 2)", "items.includes(2, 2)"],
    ["items.includes(1, -1)", "!items.includes(1, -1)"],
    ["!items.includes(2, -1)", "items.includes(2, -1)"],
    ["new Uint8Array(items).includes(1, 1)", "!new Uint8Array(items).includes(1, 1)"],
    ['"a".split(undefined, NaN).length === 0', '"a".split(undefined, NaN).length === 1'],
    [
      "'aa'.split(Object.assign(/a/, { constructor: Object })).length === 3",
      "'aa'.split(Object.assign(/a/, { constructor: Object })).length === 2",
    ],
    [
      "Object.keys(Object.assign('a', {})).length === 1",
      "Object.keys(Object.assign('a', {})).length === 0",
    ],
    [
      '"a-b".split("-", true as never).length === 1',
      '"a-b".split("-", true as never).length === 0',
    ],
    [
      '"a-b".split(/-/, true as never).length === 1',
      '"a-b".split(/-/, true as never).length === 0',
    ],
    ["Number(2n) === 2", "Number(2n) === 0"],
    [
      'createHash("shake256", { outputLength: 4 }).digest("hex").length === 8',
      'createHash("shake256", { outputLength: 4 }).digest("hex").length === 64',
    ],
    [
      'typeof createHash("sha256").copy === "function"',
      'typeof createHash("sha256").copy === "undefined"',
    ],
    ['channel("a") === channel("a")', 'channel("a") !== channel("a")'],
    ['channel("a").name === "a"', 'channel("a").name === undefined'],
    [
      'typeof new Intl.Segmenter("en").segment("ab").containing === "function"',
      'typeof new Intl.Segmenter("en").segment("ab").containing === "undefined"',
    ],
    ['!Object.hasOwn(items.values(), "next")', 'Object.hasOwn(items.values(), "next")'],
    ['"next" in items.values()', '!("next" in items.values())'],
    [
      "Reflect.ownKeys(new Set(items).keys()).length === 0",
      "Reflect.ownKeys(new Set(items).keys()).length > 0",
    ],
    ["items.values().next === items.keys().next", "items.values().next !== items.keys().next"],
    ["items.values().next().value === 1", "items.values().next().value !== 1"],
    [
      '!Object.hasOwn(createHash("sha256"), "update")',
      'Object.hasOwn(createHash("sha256"), "update")',
    ],
    ['!Object.hasOwn(channel("a"), "publish")', 'Object.hasOwn(channel("a"), "publish")'],
    ["[1, , 2].indexOf(undefined) < 0", "[1, , 2].indexOf(undefined) === 1"],
    [
      '"/a/".includes(Object.assign(/a/, { [Symbol.match]: false }) as never)',
      '!"/a/".includes(Object.assign(/a/, { [Symbol.match]: false }) as never)',
    ],
    [
      "[1, 2, 3].reduce((sum, one, _index, all) => { all[2] = 10; return sum + one; }, 0) === 13",
      "[1, 2, 3].reduce((sum, one, _index, all) => { all[2] = 10; return sum + one; }, 0) === 6",
    ],
    [
      "[1, 2, 3].map((one, _index, all) => { all.pop(); return one; }).length === 3",
      "[1, 2, 3].map((one, _index, all) => { all.pop(); return one; }).length === 2",
    ],
    [
      "[1, 2].findIndex((one, _index, all) => { all.push(9); return one === 9; }) < 0",
      "[1, 2].findIndex((one, _index, all) => { all.push(9); return one === 9; }) === 2",
    ],
    [
      'Array.prototype.join.call("abc", "-") === "a-b-c"',
      'Array.prototype.join.call("abc", "-") === "abc"',
    ],
    ['Array.prototype.includes.call("abc", "b")', '!Array.prototype.includes.call("abc", "b")'],
    ["Array.prototype.slice.call(5).length === 0", "Array.prototype.slice.call(5).length === 1"],
    [
      'Array.prototype.map.call("ab", () => 1).length === 2',
      'Array.prototype.map.call("ab", () => 1).length === 0',
    ],
    [
      "[...Array.prototype.keys.call(5)].length === 0",
      "[...Array.prototype.keys.call(5)].length === 1",
    ],
    [
      'Array.prototype.find.call("ab", (one) => one === "b") === "b"',
      'Array.prototype.find.call("ab", (one) => one === "b") === undefined',
    ],
    [
      'Array.prototype.concat.call("ab", "c").length === 2',
      'Array.prototype.concat.call("ab", "c").length === 3',
    ],
    [
      "Array.prototype.concat.call(1, 2).length === 2",
      "Array.prototype.concat.call(1, 2).length === 1",
    ],
    ["Array.prototype.push.call(5, 1) === 1", "Array.prototype.push.call(5, 1) === undefined"],
    [
      'Array.prototype.map.call("ab", (_one, _at, all) => typeof all)[0] === "object"',
      'Array.prototype.map.call("ab", (_one, _at, all) => typeof all)[0] === "string"',
    ],
    [
      'Array.prototype.map.call("ab", (_one, _at, all) => all.toUpperCase())[0] === "AB"',
      'Array.prototype.map.call("ab", (_one, _at, all) => all.toUpperCase())[0] === "A"',
    ],
    [
      'Array.prototype.map.call("ab", (_one, _at, all) => all + "!")[0] === "ab!"',
      'Array.prototype.map.call("ab", (_one, _at, all) => all + "!")[0] === "a!"',
    ],
    [
      'Object.keys(Array.prototype.concat.call("ab")[0]).join() === "0,1"',
      'Object.keys(Array.prototype.concat.call("ab")[0]).join() === "0,1,length"',
    ],
    [
      'JSON.stringify(Array.prototype.concat.call("ab")) === \'["ab"]\'',
      'JSON.stringify(Array.prototype.concat.call("ab")) === \'[{"0":"a","1":"b"}]\'',
    ],
    [
      'JSON.stringify([1], null, Array.prototype.concat.call(1)[0]) === "[\\n 1\\n]"',
      'JSON.stringify([1], null, Array.prototype.concat.call(1)[0]) === "[1]"',
    ],
    [
      'JSON.stringify(Array.prototype.concat.call(Symbol.iterator)) === "[{}]"',
      'JSON.stringify(Array.prototype.concat.call(Symbol.iterator)) === "[null]"',
    ],
    [
      'Object.prototype.toString.call(Array.prototype.concat.call(5)[0]) === "[object Number]"',
      'Object.prototype.toString.call(Array.prototype.concat.call(5)[0]) === "[object Object]"',
    ],
    [
      'Array.prototype.concat.call(5)[0].toFixed(1) === "5.0"',
      'Array.prototype.concat.call(5)[0].toFixed(1) === "5"',
    ],
    [
      "Array.prototype.concat.call(5)[0] + 1 === 6",
      'Array.prototype.concat.call(5)[0] + 1 === "51"',
    ],
    [
      'Array.prototype.concat.call(Symbol.iterator)[0].description === "Symbol.iterator"',
      "Array.prototype.concat.call(Symbol.iterator)[0].description === undefined",
    ],
    [
      'Array.prototype.concat.call(Symbol.iterator)[0].toString() === "Symbol(Symbol.iterator)"',
      'Array.prototype.concat.call(Symbol.iterator)[0].toString() === "Symbol()"',
    ],
    [
      "`${Array.prototype.concat.call(true)[0]}` === 'true'",
      "`${Array.prototype.concat.call(true)[0]}` === '[object Boolean]'",
    ],
    [
      "'atrue'.indexOf(Array.prototype.concat.call(true)[0]) === 1",
      "'atrue'.indexOf(Array.prototype.concat.call(true)[0]) === -1",
    ],
    ["true.toString() === 'true'", "true.toString() === '1'"],
    [
      "Array.prototype.concat.call(Symbol.iterator)[0] == Symbol.iterator",
      "Array.prototype.concat.call(Symbol.iterator)[0] == Symbol.match",
    ],
    [
      "typeof Reflect.get([1], Array.prototype.concat.call(Symbol.iterator)[0]) === 'function'",
      "typeof Reflect.get([1], Array.prototype.concat.call(Symbol.iterator)[0]) === 'undefined'",
    ],
    [
      "Array.prototype.concat.call(Symbol.iterator)[0].valueOf() === Symbol.iterator",
      "Array.prototype.concat.call(Symbol.iterator)[0].valueOf() === Array.prototype.concat.call(Symbol.iterator)[0]",
    ],
    [
      "Object.assign(Array.prototype.concat.call(Symbol.iterator)[0], { valueOf: () => 7 }) == Symbol.iterator",
      "Object.assign(Array.prototype.concat.call(Symbol.iterator)[0], { valueOf: () => 7 }) == Symbol.match",
    ],
    [
      "typeof Reflect.get([1], Object.assign(Array.prototype.concat.call(Symbol.iterator)[0], { toString: () => '0' })) === 'function'",
      "typeof Reflect.get([1], Object.assign(Array.prototype.concat.call(Symbol.iterator)[0], { toString: () => '0' })) === 'number'",
    ],
    [
      "Symbol.prototype.toString.call(Object.assign(Array.prototype.concat.call(Symbol.iterator)[0], { toString: () => 'a' })) === 'Symbol(Symbol.iterator)'",
      "Symbol.prototype.toString.call(Object.assign(Array.prototype.concat.call(Symbol.iterator)[0], { toString: () => 'a' })) === 'a'",
    ],
    [
      "Symbol.prototype.valueOf.call(Object.setPrototypeOf(Array.prototype.concat.call(Symbol.iterator)[0], null)) === Symbol.iterator",
      "Symbol.prototype.valueOf.call(Object.setPrototypeOf(Array.prototype.concat.call(Symbol.iterator)[0], null)) === undefined",
    ],
    [
      "Object.assign(Array.prototype.concat.call(Symbol.iterator)[0], { toString: () => 'a' }).description === 'Symbol.iterator'",
      "Object.assign(Array.prototype.concat.call(Symbol.iterator)[0], { toString: () => 'a' }).description === 'a'",
    ],
    [
      "Object.prototype.toString.call(Object.setPrototypeOf(Array.prototype.concat.call(Symbol.iterator)[0], null)) === '[object Object]'",
      "Object.prototype.toString.call(Object.setPrototypeOf(Array.prototype.concat.call(Symbol.iterator)[0], null)) === '[object Symbol]'",
    ],
    [
      "Object.assign(Array.prototype.concat.call('ab')[0], { toString: () => 'xy' }).at(0) === 'x'",
      "Object.assign(Array.prototype.concat.call('ab')[0], { toString: () => 'xy' }).at(0) === 'a'",
    ],
    [
      "String.prototype.at.call(Object.setPrototypeOf(Array.prototype.concat.call('ab')[0], { toString: () => 'xy' }), 0) === 'x'",
      "String.prototype.at.call(Object.setPrototypeOf(Array.prototype.concat.call('ab')[0], { toString: () => 'xy' }), 0) === 'a'",
    ],
    [
      "String.prototype.at.call({ toString: () => 'xy' }, 0) === 'x'",
      "String.prototype.at.call({ toString: () => 'xy' }, 0) === '['",
    ],
    [
      "String.prototype.toString.call(Object.assign(Array.prototype.concat.call('ab')[0], { toString: () => 'xy' })) === 'ab'",
      "String.prototype.toString.call(Object.assign(Array.prototype.concat.call('ab')[0], { toString: () => 'xy' })) === 'xy'",
    ],
    [
      "Number.prototype.valueOf.call(Object.setPrototypeOf(Array.prototype.concat.call(5)[0], null)) === 5",
      "Number.prototype.valueOf.call(Object.setPrototypeOf(Array.prototype.concat.call(5)[0], null)) === 0",
    ],
    [
      "Number.prototype.toFixed.call(Object.assign(Array.prototype.concat.call(5)[0], { valueOf: () => 7 }), 1) === '5.0'",
      "Number.prototype.toFixed.call(Object.assign(Array.prototype.concat.call(5)[0], { valueOf: () => 7 }), 1) === '7.0'",
    ],
    [
      "Object.prototype.toString.call(Boolean.prototype) === '[object Boolean]'",
      "Object.prototype.toString.call(Boolean.prototype) === '[object Object]'",
    ],
    ["Number.prototype.valueOf() === 0", "Number.prototype.valueOf() === 1"],
    ["String.prototype.valueOf() === ''", "String.prototype.valueOf() === 'a'"],
    [
      "JSON.stringify([Object.assign(Array.prototype.concat.call(5)[0], { valueOf: () => 7 })]) === '[7]'",
      "JSON.stringify([Object.assign(Array.prototype.concat.call(5)[0], { valueOf: () => 7 })]) === '[5]'",
    ],
    [
      "JSON.stringify([Object.assign(Array.prototype.concat.call('ab')[0], { toString: () => 'xy' })]) === '[\"xy\"]'",
      "JSON.stringify([Object.assign(Array.prototype.concat.call('ab')[0], { toString: () => 'xy' })]) === '[\"ab\"]'",
    ],
    [
      "JSON.stringify([Object.assign(Array.prototype.concat.call(true)[0], { valueOf: () => 7 })]) === '[true]'",
      "JSON.stringify([Object.assign(Array.prototype.concat.call(true)[0], { valueOf: () => 7 })]) === '[7]'",
    ],
    [
      "JSON.stringify([1], null, Object.assign(Array.prototype.concat.call(1)[0], { valueOf: () => 2 })) === '[\\n  1\\n]'",
      "JSON.stringify([1], null, Object.assign(Array.prototype.concat.call(1)[0], { valueOf: () => 2 })) === '[1]'",
    ],
    [
      "JSON.stringify({ true: 1, null: 2, 3: 4, a: 5 }, [true, null, 3, { toString: () => 'a' }] as never) === '{\"3\":4}'",
      'JSON.stringify({ true: 1, null: 2, 3: 4, a: 5 }, [true, null, 3, { toString: () => \'a\' }] as never) === \'{"true":1,"null":2,"3":4,"a":5}\'',
    ],
    [
      "JSON.stringify({ ab: 1, 5: 2 }, [Array.prototype.concat.call('ab')[0], Array.prototype.concat.call(5)[0]]) === '{\"ab\":1,\"5\":2}'",
      "JSON.stringify({ ab: 1, 5: 2 }, [Array.prototype.concat.call('ab')[0], Array.prototype.concat.call(5)[0]]) === '{}'",
    ],
    [
      "Reflect.get(Symbol.prototype, Symbol.toPrimitive).call(Symbol.match) === Symbol.match",
      "Reflect.get(Symbol.prototype, Symbol.toPrimitive).call(Symbol.match) === 'Symbol(Symbol.match)'",
    ],
    [
      'Object.prototype.toString.call(count / 2) === "[object Number]"',
      'Object.prototype.toString.call(count / 2) === "[object Object]"',
    ],
    [
      "typeof Object.prototype.valueOf.call(1) === 'object'",
      "typeof Object.prototype.valueOf.call(1) === 'number'",
    ],
    [
      "(Object.prototype.valueOf.call(1) as never) == 1",
      "(Object.prototype.valueOf.call(1) as never) == 2",
    ],
    [
      'Reflect.get(RegExp.prototype, "source") === "(?:)"',
      'Reflect.get(RegExp.prototype, "source") === undefined',
    ],
    [
      'Reflect.get(RegExp.prototype, "global") === undefined',
      'Reflect.get(RegExp.prototype, "global") === false',
    ],
    [
      "RegExp.prototype.toString.call({ source: 'a', flags: 'g' }) === '/a/g'",
      "RegExp.prototype.toString.call({ source: 'a', flags: 'g' }) === '/(?:)/'",
    ],
    [
      "String(Object.create(/a/, { source: { value: 'b' }, flags: { value: 'i' } })) === '/b/i'",
      "String(Object.create(/a/, { source: { value: 'b' }, flags: { value: 'i' } })) === '/a/'",
    ],
    [
      "String(new Proxy(/a/g, { get: (held, key) => Reflect.get(held, key, held) })) === '/a/g'",
      "String(new Proxy(/a/g, { get: (held, key) => Reflect.get(held, key, held) })) === '/a/'",
    ],
    [
      "Reflect.get(RegExp.prototype, 'flags', { sticky: 'x', dotAll: 0, hasIndices: {} }) === 'dy'",
      "Reflect.get(RegExp.prototype, 'flags', { sticky: 'x', dotAll: 0, hasIndices: {} }) === 'yd'",
    ],
    ["/a/dgimsuy.flags === 'dgimsuy'", "/a/dgimsuy.flags === 'dgimsyu'"],
    ["/a/v.flags === 'v'", "/a/v.flags === 'u'"],
    [
      "String(Object.defineProperty(/a/g, 'source', { value: 'b' })) === '/b/g'",
      "String(Object.defineProperty(/a/g, 'source', { value: 'b' })) === '/a/g'",
    ],
    [
      "Object.defineProperty(/a/, 'sticky', { value: true }).flags === 'y'",
      "Object.defineProperty(/a/, 'sticky', { value: true }).flags === ''",
    ],
    [
      "JSON.stringify({ valueOf: () => 1 / 0, toJSON: Date.prototype.toJSON }) === 'null'",
      "JSON.stringify({ valueOf: () => 1 / 0, toJSON: Date.prototype.toJSON }) === '{}'",
    ],
    [
      "JSON.stringify({ toISOString: () => 'now', toJSON: Date.prototype.toJSON }) === '\"now\"'",
      "JSON.stringify({ toISOString: () => 'now', toJSON: Date.prototype.toJSON }) === '{}'",
    ],
    [
      "JSON.stringify(Object.assign(new Date(0), { toISOString: () => 'now' })) === '\"now\"'",
      "JSON.stringify(Object.assign(new Date(0), { toISOString: () => 'now' })) === '\"1970-01-01T00:00:00.000Z\"'",
    ],
    ["new Date(NaN).toJSON() === null", "new Date(NaN).toJSON() === ''"],
    [
      "'aa'.replace(Object.assign(/a/g, { constructor: Object }), 'b') === 'bb'",
      "'aa'.replace(Object.assign(/a/g, { constructor: Object }), 'b') === 'ba'",
    ],
    [
      "'aa'.match(Object.assign(/a/g, { constructor: Object })).length === 2",
      "'aa'.match(Object.assign(/a/g, { constructor: Object })).length === 1",
    ],
    [
      "'aa'.split(Object.assign(/a/g, { constructor: RegExp })).length === 3",
      "'aa'.split(Object.assign(/a/g, { constructor: RegExp })).length === 2",
    ],
    [
      "'xxzz'.search(Object.defineProperty(/z/, 'flags', { value: 1 })) === 2",
      "'xxzz'.search(Object.defineProperty(/z/, 'flags', { value: 1 })) === -1",
    ],
    [
      "[].concat({ length: 0, [Symbol.isConcatSpreadable]: true } as never).length === 0",
      "[].concat({ length: 0, [Symbol.isConcatSpreadable]: true } as never).length === 1",
    ],
    [
      "[1].concat({ length: 1, 0: count, [Symbol.isConcatSpreadable]: true } as never)[1] === count",
      "[1].concat({ length: 1, 0: count, [Symbol.isConcatSpreadable]: true } as never).length === 1",
    ],
    [
      "[1].concat({ length: 3, [Symbol.isConcatSpreadable]: false } as never).length === 2",
      "[1].concat({ length: 3, [Symbol.isConcatSpreadable]: false } as never).length === 4",
    ],
    [
      "[1].concat(Object.assign([2, 3], { [Symbol.isConcatSpreadable]: 0 }) as never).length === 2",
      "[1].concat(Object.assign([2, 3], { [Symbol.isConcatSpreadable]: 0 }) as never).length === 3",
    ],
    [
      "Reflect.get({ get a() { return this === undefined ? 1 : 9; } }, 'a', undefined) === 1",
      "Reflect.get({ get a() { return this === undefined ? 1 : 9; } }, 'a', undefined) === 9",
    ],
    [
      "[1].concat(new Proxy([2, 3], {})).length === 3",
      "[1].concat(new Proxy([2, 3], {})).length === 2",
    ],
    [
      "items.values().take(1).toArray().length === 1",
      "items.values().take(1).toArray().length === 2",
    ],
    [
      "(() => { const list = [1, 2]; list.length = { valueOf: () => 1 } as never; return list.length === 1; })()",
      "(() => { const list = [1, 2]; list.length = { valueOf: () => 1 } as never; return list.length === 2; })()",
    ],
  ])("tells %s from %s", (right, wrong) => {
    expect(compileClaim(right)).toContain("isRight ==\n  count < 3\n");
    expect(compileClaim(wrong)).toContain("isRight ==\n  FALSE\n");
  });

  it("indents JSON by a number that the state gives", () => {
    const claim = 'JSON.stringify([1], null, count < 3 ? count + 1 : 1) === "[1]"';
    expect(compileClaim(claim)).toContain("isRight ==\n  count < 3 /\\ count + 1 < 1\n");
  });

  it.each([
    '"a-b".split("-", 1n as never)',
    '"a-b".split(/-/, 1n as never)',
    "items.slice(1n as never)",
    "items.copyWithin(1n as never, 0)",
    "items.splice(1n as never)",
    "items.includes(2, 1n as never)",
    "items.fill(0, 1n as never)",
    "(items.length = 1n as never)",
    "(items.length = Symbol.iterator as never)",
    "[[1]].flat(1n as never)",
    "Array.from({ length: 1n as never })",
    "new ArrayBuffer(1n as never)",
    "items.at({ valueOf: () => 1n } as never)",
    "items.at(Symbol.iterator as never)",
    "[2, 1].sort(() => 1n as never)",
    "Math.abs(1n as never)",
    "Math.max(1n as never, 0)",
    "isNaN(1n as never)",
    "new Date(1n as never)",
    "Date.UTC(1n as never)",
    "new Uint8Array(1n as never)",
    "Object.setPrototypeOf({}, 1 as never)",
    "[{}].forEach((one) => Object.setPrototypeOf(one, one))",
    "[{}].forEach((one) => Object.setPrototypeOf(one, Object.create(one)))",
    "Object.fromEntries('a' as never)",
    "new Map('a' as never)",
    "new WeakMap().set(1 as never, 1)",
    "new WeakSet().add(1 as never)",
    "Array.from([], 1 as never)",
    "[].find(1 as never)",
    "[].reduce(1 as never, 0)",
    "new Set().forEach(1 as never)",
    "'a'.includes(/a/ as never)",
    "String.raw(0 as never)",
    "Reflect.apply(Math.max, undefined, 1 as never)",
    "Symbol.prototype.toString.call(1)",
    "`${Array.prototype.concat.call(Symbol.iterator)[0]}`",
    "Symbol.prototype.valueOf.call(1)",
    "Number.prototype.toFixed.call(Object.create(Array.prototype.concat.call(5)[0]), 1)",
    "Object.create(Array.prototype.concat.call(true)[0]) + 1",
    "String.prototype.valueOf.call(Object.create(Object.create(Array.prototype.concat.call('ab')[0])))",
    "Object.assign(Array.prototype.concat.call(Symbol.iterator)[0], { [Symbol.toPrimitive]: () => 1 })",
    "Object.assign(new Date(0), { [Symbol.toPrimitive]: () => 1 })",
    "RegExp.prototype.toString.call(Object.create(/a/))",
    "RegExp.prototype.toString.call(new Proxy(/a/, {}))",
    "JSON.stringify(Object.setPrototypeOf(Array.prototype.concat.call(3n)[0], Date.prototype))",
    "Date.prototype.toJSON.call({ valueOf: () => 1 })",
    "Boolean.prototype.toString.call(1 as never)",
    'Array.prototype.push.call("ab", "c")',
    'Array.prototype.pop.call("ab")',
    'Array.prototype.pop.call("")',
    'Array.prototype.fill.call("ab", 1)',
    'Array.prototype.sort.call("ab")',
    'Array.prototype.map.call("ab", (_one, _at, all: any) => delete all[0])',
    'Array.prototype.map.call("ab", (_one, _at, all: any) => (all.length = 0))',
    'Array.prototype.forEach.call("a", () => { throw new RangeError("a"); })',
    'RegExp.prototype.exec.call({} as never, "a")',
    'RegExp.prototype.test.call({} as never, "a")',
    'Object.create(/a/).test("a")',
    "Object.prototype.valueOf.call(undefined)",
    'Reflect.get(RegExp.prototype, "source", {})',
    'Reflect.get(RegExp.prototype, "global", {})',
    "new (BigInt as never as new (value: number) => bigint)(1)",
    "[1].concat({ length: 2 ** 53, [Symbol.isConcatSpreadable]: true } as never)",
    "Number.prototype.valueOf.call({} as never)",
    "Symbol.prototype.toString.call({})",
    "Reflect.get(Symbol.prototype, 'description')",
  ])("knows that %s throws", (call) => {
    const claim = `(() => { try { ${call}; return false; } catch { return true; } })()`;
    expect(compileClaim(claim)).toContain("isRight ==\n  count < 3\n");
  });

  it.each([
    [
      "'aa'.replace(Object.defineProperty(/a/g, 'flags', { value: 1 }), 'b') === 'ba'",
      "a RegExp with flags of its own",
    ],
    [
      "new Intl.NumberFormat('en', Array.prototype.concat.call('ab')[0]).format(1) === '1'",
      "a call of one of JavaScript's own functions with an object",
    ],
    [
      "[].concat({ length: 2 ** 53, [Symbol.isConcatSpreadable]: true } as never).length === 0",
      "a concat with a list of more than 100000 elements",
    ],
    [
      "RegExp.prototype.test.call({ exec: () => null } as never, 'a') === false",
      "RegExp.prototype.test of an object that is not a RegExp",
    ],
  ])("refuses %s", (claim, reason) => {
    const guarded = `(() => { try { return ${claim}; } catch { return true; } })()`;
    expect(() => compileClaim(guarded)).toThrow(reason);
  });

  const compileReader = (reader: string, claim: string) =>
    compileSymbolicProofSpec({
      source: desugar(
        `import { getBuiltinModule } from "node:process";
import { TLA } from "tla";
interface Item {
  name: number;
}
type Shape = { kind: "circle"; radius: number } | { kind: "square"; side: number };
interface Marked {
  [Symbol.isConcatSpreadable]: boolean;
}
const isConcatSpreadable: unique symbol = Symbol("own");
class Keys {
  static readonly isConcatSpreadable: unique symbol = Symbol("own");
}
const flag: typeof Symbol.isConcatSpreadable = Symbol.isConcatSpreadable;
interface Own {
  [isConcatSpreadable]: true;
  length: 0;
}
interface OwnField {
  [Keys.isConcatSpreadable]: true;
  length: 0;
}
interface Renamed {
  [flag](): void;
  length: 0;
}
interface Never {
  [Symbol.isConcatSpreadable]: false;
  length: number;
}
interface Hidden {
  get [Symbol.isConcatSpreadable](): boolean;
  length: 0;
}
interface Indexed {
  [key: symbol]: boolean;
  length: 0;
}
let count = 0;
export const step = () => {
  count = 1 - count;
};
export const read = ${reader};
TLA.contract(read, ({ args, exit }) => ${claim});
`,
        "spec.ts",
        "prove",
      ),
      fileName: "spec.ts",
    }).source;

  const compileContract = (body: string, claim: string) =>
    compileReader(`(note: unknown) => { ${body} return 1; }`, claim);

  const runWithNote = (body: string, note: unknown): unknown =>
    Function(
      "note",
      "getBuiltinModule",
      ts.transpile(`"use strict"; ${body} return 1;`, { target: ts.ScriptTarget.ESNext }),
    )(note, process.getBuiltinModule);

  const PROVED = /\nreadContract ==\n {2}TRUE\n/;

  it.each([
    "new WeakSet().add(note as object);",
    "new WeakSet([note as object]);",
    "new WeakMap().set(note as object, 1);",
    "new WeakMap([[note as object, 1]]);",
    "for (const _item of { [Symbol.iterator]: () => ({ next: () => ({ value: 1 }), return: () => note }) } as never) break;",
  ])("knows that an unknown value may or may not fit in %s", (body) => {
    expect(runWithNote(body, {})).toBe(1);
    expect(() => runWithNote(body, 1)).toThrow(TypeError);
    expect(compileContract(body, "!exit.ok")).not.toMatch(PROVED);
    expect(compileContract(body, "exit.ok")).not.toMatch(PROVED);
  });

  it.each([
    'if (typeof note !== "object" || note === null) return 1; const seen = new WeakSet(); seen.add(note); if (!seen.has(note)) return 2;',
    'if (typeof note === "function") new WeakMap().set(note, 1);',
    'if (note && typeof note === "object") new WeakSet().add(note);',
    "const seen = new WeakSet(); try { seen.add(note as object); } catch { return 1; } if (!seen.has(note as object)) return 2;",
  ])("knows which unknown values fit in a WeakSet: %s", (body) => {
    for (const note of [undefined, null, 1, "a", {}, [], () => 1, Symbol("a"), Symbol.for("a")]) {
      expect(runWithNote(body, note)).toBe(1);
    }
    expect(compileContract(body, "exit.ok && exit.value === 1")).toMatch(PROVED);
  });

  it("proves what a guard says about an unknown value", () => {
    const guard = 'typeof note === "object" && note !== null && "name" in note';
    const body = `if (${guard}) return 2;`;
    expect(runWithNote(body, "name")).toBe(1);
    expect(runWithNote(body, { name: 1 })).toBe(2);
    const claim = 'typeof args[0] !== "string" || (exit.ok && exit.value === 1)';
    expect(compileContract(body, claim)).toMatch(PROVED);
  });

  it.each([
    [
      "{ length: 2, 0: 1, 1: 2, [Symbol.isConcatSpreadable]: note }",
      2,
      "!!args[0] || exit.value === 2",
    ],
    [
      "Object.assign([2, 3], { [Symbol.isConcatSpreadable]: note })",
      1,
      "!args[0] || exit.value === 1",
    ],
  ])("asks what an unknown symbol says about a concat of %s", (item, missing, claim) => {
    const body = `if ([1].concat(${item} as never).length === 2) return 2;`;
    // oxlint-disable-next-line tla-ts/no-positional-flags -- this boolean is a value, not an option
    expect(runWithNote(body, true)).toBe(1);
    expect(runWithNote(body, 0)).toBe(2);
    expect(runWithNote(body, undefined)).toBe(missing);
    expect(compileContract(body, claim)).toMatch(PROVED);
    expect(compileContract(body, `args[0] !== undefined || exit.value === ${missing}`)).toMatch(
      PROVED,
    );
    expect(compileContract(body, `args[0] !== undefined || exit.value !== ${missing}`)).not.toMatch(
      PROVED,
    );
    expect(compileContract(body, "exit.value === 1")).not.toMatch(PROVED);
    expect(compileContract(body, "exit.value === 2")).not.toMatch(PROVED);
  });

  it.each([
    [
      "(first: Item, second: Item) => [first].concat(second)[1] === second",
      "exit.value",
      "!exit.value",
      'typeof exit.value === "boolean"',
    ],
    [
      "(first: Item, second: Item) => [first, second].reduce<Item[]>((all, item) => all.concat(item), [])[1] === second",
      "exit.value",
      "!exit.value",
      'typeof exit.value === "boolean"',
    ],
    [
      "(shape: Shape) => [0].concat(shape as never).length",
      "exit.value === 2",
      "exit.value === 3",
      'typeof exit.value === "number"',
    ],
  ])("asks whether an object in a concat is a list: %s", (reader, right, wrong, holds) => {
    expect(compileReader(reader, right)).not.toMatch(PROVED);
    expect(compileReader(reader, wrong)).not.toMatch(PROVED);
    expect(compileReader(reader, `!exit.ok || ${holds}`)).toMatch(PROVED);
  });

  it("finds the callers that pass a list for an object", () => {
    const first: NamedItem = { name: 0 };
    const second: NamedItem = Object.assign([1, 2], { name: 1 });
    expect([first].concat(second)[1]).not.toBe(second);
    const isOwn: unique symbol = Symbol("own");
    const empty: [] = [];
    const marked: { [isOwn]: true } = { [isOwn]: true };
    const own: { [isOwn]: true; length: 0 } = Object.assign(empty, marked);
    const numbers: unknown[] = [1];
    expect(numbers.concat(own)).toEqual([1]);
  });

  it.each(["Own", "OwnField"])("asks whether an empty %s in a concat is a list", (type) => {
    const reader = `(item: ${type}) => [1].concat(item as never).length`;
    expect(compileReader(reader, "exit.value === 1")).not.toMatch(PROVED);
    expect(compileReader(reader, "exit.value === 2")).not.toMatch(PROVED);
    expect(compileReader(reader, '!exit.ok || typeof exit.value === "number"')).toMatch(PROVED);
  });

  it.each([
    ["Renamed", 1, 2],
    ["Never", 2, 1],
  ])("tells the symbol of a concat from the program's own: %s", (type, right, wrong) => {
    const reader = `(item: ${type}) => [1].concat(item as never).length`;
    expect(compileReader(reader, `exit.value === ${right}`)).toMatch(PROVED);
    expect(compileReader(reader, `exit.value === ${wrong}`)).not.toMatch(PROVED);
  });

  it.each(["Hidden", "Indexed"])("doesn't guess the symbol of a concat for %s", (type) => {
    const reader = `(item: ${type}) => [1].concat(item as never).length`;
    expect(compileReader(reader, "exit.value === 1")).not.toMatch(PROVED);
    expect(compileReader(reader, "exit.value === 2")).not.toMatch(PROVED);
  });

  it("asks the symbol of a concat if the type names it", () => {
    expect(() =>
      compileReader("(item: Marked) => [0].concat(item as never).length", "exit.value === 2"),
    ).toThrow("tla-ts can't prove");
  });

  it("asks whether an unknown constructor of a pattern is RegExp", () => {
    const body =
      'const given = Object.defineProperty(/a/g, "constructor", { get: () => note }); if (RegExp(given) === given) return 2;';
    expect(runWithNote(body, RegExp)).toBe(2);
    expect(runWithNote(body, 1)).toBe(1);
    expect(compileContract(body, "exit.ok")).toMatch(PROVED);
    expect(compileContract(body, "exit.value === 1")).not.toMatch(PROVED);
    expect(compileContract(body, "exit.value === 2")).not.toMatch(PROVED);
    expect(compileContract(body, "args[0] === RegExp || exit.value === 1")).toMatch(PROVED);
  });

  it.each([
    "if (note instanceof Array) new WeakSet().add(note);",
    "class Item {} const Bound = Item.bind(undefined); if (note instanceof Bound) new WeakSet().add(note);",
    "const Bare = Object.setPrototypeOf(function () {}, null); if (note instanceof Bare) new WeakSet().add(note);",
  ])("throws only what a Proxy throws in the usual instanceof: %s", (body) => {
    const trapped = new Proxy(
      {},
      {
        getPrototypeOf: () => {
          throw new RangeError("trap");
        },
      },
    );
    expect(runWithNote(body, 5)).toBe(1);
    expect(() => runWithNote(body, trapped)).toThrow(RangeError);
    expect(compileContract(body, "exit.ok")).not.toMatch(PROVED);
    expect(compileContract(body, "!exit.ok || exit.value === 1")).toMatch(PROVED);
    expect(compileContract(body, 'typeof args[0] === "object" || exit.ok')).not.toMatch(PROVED);
    expect(
      compileContract(
        body,
        'typeof args[0] === "object" || typeof args[0] === "function" || exit.ok',
      ),
    ).toMatch(PROVED);
  });

  it.each([
    "class Odd { static [Symbol.hasInstance]() { return true; } } const Bound = Odd.bind(undefined); if (note instanceof Bound) new WeakSet().add(note);",
    "class Item {} if (note instanceof Item) return 1; Object.defineProperty(Item, Symbol.hasInstance, { value: () => true }); if (note instanceof Item) new WeakSet().add(note);",
    "class Item {} const isItem = note instanceof Item; Object.defineProperty(Item, Symbol.hasInstance, { value: () => true }); if (note instanceof Item) new WeakSet().add(note as object); if (isItem) return 1;",
    "const plain = {} as never; if (note instanceof plain) new WeakSet().add(note as object);",
  ])("doesn't take a class's own instanceof for the usual one: %s", (body) => {
    expect(() => runWithNote(body, 5)).toThrow(TypeError);
    expect(compileContract(body, "exit.ok")).not.toMatch(PROVED);
  });

  it.each([
    ["new Map([note as never]);", [1, 2]],
    ["new WeakMap([note as never]);", [{}, 2]],
    ["Object.fromEntries([note as never]);", ["a", 2]],
    ["(() => 1).apply(undefined, note as never);", []],
    ["Reflect.apply(() => 1, undefined, note as never);", []],
    ["getBuiltinModule(note as never);", "ab"],
    ["(Object.assign([1], { join: note }) as unknown[]).toString();", () => 1],
    [
      "for (const _item of { [Symbol.iterator]: () => note } as never) break;",
      [][Symbol.iterator](),
    ],
    [
      "for (const _item of { [Symbol.iterator]: () => ({ next: () => note }) } as never) break;",
      { done: true },
    ],
  ])("refuses to say that %s throws", (body, note) => {
    expect(runWithNote(body, note)).toBe(1);
    expect(() => compileContract(body, "!exit.ok")).toThrow("whose type says nothing about it");
  });
});
