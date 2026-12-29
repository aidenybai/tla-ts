import { describe, expect, it } from "vite-plus/test";
import { createStepEngineHarness, getCounts } from "./step-engine-harness";

const harness = createStepEngineHarness();

const checkBothEngines = async (start: string, body: string) => {
  const source = `let isDone = false;
export const run = ${start} => {
  if (isDone) return;
  isDone = true;
  ${body}
};
`;
  const settings = { config: "CHECK_DEADLOCK FALSE" };
  const native = await harness.checkModel(source, "differential", undefined, undefined, settings);
  const plain = await harness.checkModel(source, "off", undefined, undefined, settings);
  expect(getCounts(native)).toEqual(getCounts(plain));
  return native;
};

const VALUES = [
  "Date.now()",
  "performance.now()",
  "Math.random()",
  "Math.random().toString(36).slice(2)",
];

describe.each(VALUES)("gives %s", (value) => {
  it.each([
    ["an async function returns it", `const got = await read();`],
    ["Promise.resolve takes it", `const got = await Promise.resolve(${value});`],
    [
      "a promise's executor resolves to it",
      `const got = await new Promise((resolve) => resolve(${value}));`,
    ],
    ["Promise.all takes its promise", `const got = (await Promise.all([read(), 1]))[0];`],
    [
      "Promise.race takes its promise",
      `const got = await Promise.race([read(), new Promise(() => {})]);`,
    ],
    [
      "Promise.allSettled takes its promise",
      `const got = ((await Promise.allSettled([read()]))[0] as any).value;`,
    ],
    [
      "Promise.allSettled takes a promise rejected with it",
      `const got = ((await Promise.allSettled([Promise.reject(${value})]))[0] as any).reason;`,
    ],
    [
      "Promise.any takes a promise rejected with it",
      `const got = await Promise.any([Promise.reject(${value})]).catch((error: any) => error.errors[0]);`,
    ],
    ["a finally passes it on", `const got = await read().finally(() => 1);`],
    [
      "a finally passes it on as a reason",
      `const got = await Promise.reject(${value}).finally(() => 1).catch((reason: unknown) => reason);`,
    ],
    ["a then passes it on", `const got = await read().then((inner) => inner);`],
    [
      "a thenable resolves to it",
      `const got = await { then: (resolve: any) => resolve(${value}) };`,
    ],
    [
      "a thenable resolves to one it holds",
      `const got = await { at: ${value}, then(this: any, resolve: any) { resolve(this.at); } };`,
    ],
    [
      "an async generator yields it",
      `const got = (await (async function* () { yield ${value}; })().next()).value;`,
    ],
    [
      "an async generator returns its promise",
      `const got = (await (async function* () {})().return(read())).value;`,
    ],
    [
      "an async generator returns a promise rejected with it",
      `const got = await (async function* () {})().return(Promise.reject(${value})).catch((reason: unknown) => reason);`,
    ],
    [
      "a promise's executor rejects with it",
      `const got = await new Promise((_resolve, reject) => reject(${value})).catch((reason: unknown) => reason);`,
    ],
    [
      "a promise rejects with it",
      `const got = await Promise.reject(${value}).catch((reason: unknown) => reason);`,
    ],
  ])("where %s", async (_name, statement) => {
    const result = await checkBothEngines(
      "async ()",
      `const read = async () => ${value};
  ${statement}
  if (typeof got !== typeof ${value}) throw new Error("wrong");`,
    );
    expect(result.message).toBeUndefined();
    expect(result.distinct).toBe(2);
  });

  it.each([
    ["an array pattern", `const [got] = [${value}, 1];`],
    ["an array pattern with a default", `const [got = {}] = [${value}];`],
    ["the rest of an array pattern", `const [, ...rest] = [1, ${value}]; const got = rest[0];`],
    ["a swap", `let got: any = 1, other: any = ${value}; [got, other] = [other, got];`],
    ["for-of", `let got: any; for (const inner of [${value}]) got = inner;`],
    [
      "for-of over entries",
      `let got: any; for (const [, inner] of [${value}].entries()) got = inner;`,
    ],
    [
      "for-of over a generator",
      `let got: any; for (const inner of (function* () { yield ${value}; })()) got = inner;`,
    ],
    [
      "for-of over an iterator with its own next",
      `let got: any, index = 0;
  const next = () => ({ done: index++ > 0, value: ${value} });
  for (const inner of { [Symbol.iterator]: () => ({ next }) } as any) got = inner;`,
    ],
    [
      "for-of over an iterator that passes on another's result",
      `let got: any;
  const next = ((inner) => () => inner.next())([${value}].values());
  for (const inner of { [Symbol.iterator]: () => ({ next }) } as any) got = inner;`,
    ],
    [
      "for-of over a subclass of Array",
      `class Own extends Array { *[Symbol.iterator]() { yield this[0]; } }
  const own: any = new Own(); own[0] = ${value};
  let got: any; for (const inner of own) got = inner;`,
    ],
    ["for-await over an array", `let got: any; for await (const inner of [${value}]) got = inner;`],
    [
      "for-await over an array of rejected promises",
      `let got: any; try { for await (const inner of [Promise.reject(${value})]) got = {}; } catch (reason) { got = reason; }`,
    ],
    [
      "for-await over an async generator",
      `let got: any; for await (const inner of (async function* () { yield ${value}; })()) got = inner;`,
    ],
    [
      "for-await in a text that eval runs",
      `const got = await (0, eval)("(async (list) => { for await (const inner of list) return inner; })")((async function* () { yield ${value}; })());`,
    ],
    ["next", `const got = [${value}].values().next().value;`],
    ["yield*", `const [got] = (function* () { yield* [${value}]; })();`],
    [
      "yield* that ends with it",
      `const [got] = (function* () { yield yield* (function* () { return ${value}; })(); })();`,
    ],
    [
      "yield* in an async generator",
      `let got: any; for await (const inner of (async function* () { yield* [${value}]; })()) got = inner;`,
    ],
    [
      "return through yield*",
      `const own: any = (function* () { yield* { [Symbol.iterator]: () => ({ next: () => ({ done: false }), return: () => ({ done: true, value: ${value} }) }) } as any; })();
  own.next(); const got = own.return().value;`,
    ],
    ["a spread into an array", `const got = [...[${value}]][0];`],
    ["a spread into a call", `const got = ((...all: any[]) => all[0])(...[${value}]);`],
    ["a spread into an object", `const got = { ...{ at: ${value} } }.at;`],
    ["the rest of an object pattern", `const { ...rest } = { at: ${value} }; const got = rest.at;`],
    ["Array.from", `const got = Array.from([${value}], (inner) => inner)[0];`],
    ["Promise.all", `const got = (await Promise.all([${value}, 1]))[0];`],
    ["Promise.race", `const got = await Promise.race([${value}]);`],
    ["Promise.allSettled", `const got = ((await Promise.allSettled([${value}]))[0] as any).value;`],
    ["Promise.any", `const got = await Promise.any([${value}]);`],
  ])("to %s", async (_name, statement) => {
    const result = await checkBothEngines(
      "async ()",
      `${statement}
  if (typeof got !== typeof ${value}) throw new Error("wrong");`,
    );
    expect(result.message).toBeUndefined();
    expect(result.distinct).toBe(2);
  });

  it.each([
    ["read from", `new Proxy(Object.freeze({ at: null }), { get: () => ${value} }).at;`],
    [
      "written to",
      `(new Proxy(Object.freeze({ at: null }), { set: () => true }) as any).at = ${value};`,
    ],
  ])("no equal of another type %s a proxy's frozen target", async (_name, statement) => {
    const result = await checkBothEngines(
      "()",
      `try {
    ${statement}
  } catch (error) {
    if (error instanceof TypeError) return;
  }
  throw new Error("wrong");`,
    );
    expect(result.message).toBeUndefined();
    expect(result.distinct).toBe(2);
  });

  it("no equal of another type", async () => {
    const result = await checkBothEngines(
      "()",
      `const got: any = ${value};
  const others: any[] = [null, undefined, true, 1n, Symbol.iterator, {}, typeof got === "string" ? 1 : "1"];
  for (const other of others) {
    if (got === other || other === got || !(got !== other)) throw new Error("wrong");
    switch (got) { case other: throw new Error("wrong"); }
    switch (other) { case got: throw new Error("wrong"); }
  }
  if (got == null || got == undefined || got == Symbol.iterator || Symbol.iterator == got) throw new Error("wrong");`,
    );
    expect(result.message).toBeUndefined();
    expect(result.distinct).toBe(2);
  });
});

const CLOCK_STOP = "can't tell here whether a time the host's clock gives equals another value";
const RANDOM_STOP = "a value made from Math.random";

describe.each([
  ["Date.now()", "5", CLOCK_STOP],
  ["Date.now()", "Date.now()", CLOCK_STOP],
  ["Math.random()", "0.5", RANDOM_STOP],
  ["Math.random()", "Math.random()", RANDOM_STOP],
])("still stops where %s may equal %s", (value, held, message) => {
  it.each([
    [
      "in a frozen object",
      `Object.defineProperty(Object.freeze({ at: ${held} }), "at", { value: ${value} });`,
    ],
    [
      "read from a proxy's frozen target",
      `new Proxy(Object.freeze({ at: ${held} }), { get: () => ${value} }).at;`,
    ],
    [
      "written to a proxy's frozen target",
      `(new Proxy(Object.freeze({ at: ${held} }), { set: () => true }) as any).at = ${value};`,
    ],
  ])("%s", async (_name, statement) => {
    const result = await checkBothEngines("()", statement);
    expect(result.message).toContain(message);
  });
});

it.each([
  "if (Math.random() === 0.5) throw new Error();",
  "if (Math.random() === Math.random()) throw new Error();",
  "switch (Math.random()) { case 0.5: throw new Error(); }",
  "switch (Math.random()) { case Math.random(): throw new Error(); }",
])("still stops at %s", async (statement) => {
  const result = await checkBothEngines("()", statement);
  expect(result.message).toContain(RANDOM_STOP);
});

const TEXT = "Math.random().toString(36)";

it.each([
  [
    "compares what a loop over an array gives",
    "for (const inner of [Math.random()]) if (inner > 0.5) break;",
  ],
  ["adds what an iterator passes on", "for (const inner of [Math.random()]) inner + 1;"],
  ["takes the largest of a spread", "Math.max(...[Math.random()]);"],
  ["stores an iterator's values as numbers", "new Float64Array([Math.random()] as any);"],
  ["keeps an iterator's values apart", "new Set([Math.random()]);"],
  [
    "looks for an iterator's values in a set",
    "(new Set([5]) as any).isSupersetOf({ size: 1, has: () => true, keys: () => [Math.random()].values() });",
  ],
  [
    "adds an iterator's values to an empty set",
    "(new Set() as any).union({ size: 1, has: () => true, keys: () => [Math.random()].values() });",
  ],
  ["names a property with an iterated value", "Object.fromEntries([[Math.random(), 1]]);"],
  ["lists an iterator's texts", `new Intl.ListFormat("en").format([${TEXT}]);`],
  ["joins a spread", "[...[Math.random()]].join();"],
  ["sorts a spread", "[...[Math.random(), Math.random()]].sort();"],
  ["looks for a value in a spread", "[...[Math.random()]].includes(0.5);"],
  ["writes a spread as JSON", `JSON.stringify({ ...{ at: ${TEXT} } });`],
  [
    "names a class with a text",
    `Object.prototype.toString.call({ [Symbol.toStringTag]: ${TEXT} });`,
  ],
  [
    "ends an iterator with one",
    "for (const _inner of { [Symbol.iterator]: () => ({ next: () => ({ done: Math.random() }) }) } as any);",
  ],
  [
    "compares it in an iterator's next",
    `const next = () => { const [value] = [Math.random()]; return { done: value === 0.5, value }; };
  for (const _inner of { [Symbol.iterator]: () => ({ next }) } as any) break;`,
  ],
  [
    "compares it in a subclass of Array",
    `class Own extends Array { *[Symbol.iterator]() { if (this[0] === 0.5) yield 1; } }
  const own: any = new Own(); own[0] = Math.random();
  for (const _inner of own) break;`,
  ],
  [
    "compares it in a getter that a spread calls",
    "({ ...{ get at() { return Math.random() === 0.5; } } });",
  ],
])("still stops where a program %s", async (_name, statement) => {
  const result = await checkBothEngines("()", statement);
  expect(result.message).toContain(RANDOM_STOP);
});
