import { describe, expect, it } from "vite-plus/test";
import { check, compile, type CheckOptions } from "../../src";
import { TlaTraceError } from "../../src/errors";
import { formatValue } from "../../src/values";

type Trace = NonNullable<CheckOptions["trace"]>;

const LOCK = `
type Client = "a" | "b";
let holder: Client | null = null;
const waiting = new Set<Client>();
let grants = 0;
export const enqueue = (client: Client) => {
  if (holder === client) return;
  waiting.add(client);
};
export const acquire = (client: Client) => {
  if (holder !== null || !waiting.has(client)) return;
  waiting.delete(client);
  holder = client;
  grants += 1;
};
export const release = (client: Client) => {
  if (holder !== client) return;
  holder = null;
};
export const isBounded = () => grants < 3;
`;

const checkLock = async (trace: Trace) =>
  check({ ...(await compile({ source: LOCK, fileName: "lock.tla.ts" })), trace });

const QUEUE = {
  source: `---- MODULE Queue ----
EXTENDS Integers, Sequences
CONSTANTS Null, Workers
VARIABLES pending, current, log
Init == pending \\in {{1, 2}, {1, 2, 3}} /\\ current = Null /\\ log = <<>>
Receive(m) == pending' = pending \\ {m} /\\ current' = [id |-> m, by |-> Null] /\\ log' = Append(log, m)
Claim(w) == current # Null /\\ current' = [current EXCEPT !.by = w] /\\ UNCHANGED <<pending, log>>
Finish == current # Null /\\ current' = Null /\\ UNCHANGED <<pending, log>>
Next == (\\E m \\in pending : Receive(m)) \\/ (\\E w \\in Workers : Claim(w)) \\/ Finish
Short == Len(log) < 3
====`,
  config: `INIT Init
NEXT Next
INVARIANT Short
CONSTANT Null = Null
CONSTANT Workers = {w1, w2}
CHECK_DEADLOCK FALSE`,
};

const checkQueue = (trace: Trace) => check({ ...QUEUE, trace });

const checkVariable = (init: string, observed: unknown) =>
  check({
    source: `---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLE x\nInit == x = ${init}\nNext == x' = x\n====`,
    config: "INIT Init\nNEXT Next",
    trace: [{ x: observed }],
  });

describe("a trace of a TypeScript model", () => {
  it("accepts the states that calls reach, whole or in part", async () => {
    const result = await checkLock([
      { holder: null, waiting: new Set(), grants: 0 },
      { waiting: ["b"] },
      { holder: "b", grants: 1 },
      {},
      { holder: null },
    ]);
    expect(result.status).toBe("success");
    expect(result.violation).toBeUndefined();
    expect(result.mismatch).toBeUndefined();
    expect(result.depth).toBe(5);
  });

  it("accepts steps that name an action, or an action and its arguments", async () => {
    const result = await checkLock([
      { holder: null },
      { action: "enqueue", state: { waiting: ["a"] } },
      { action: 'enqueue("b")' },
      { action: 'acquire("b")', state: { waiting: ["a"] } },
      { action: "release", state: { holder: null } },
    ]);
    expect(result.status).toBe("success");
  });

  it("accepts a call that the model returns early from, where the state stays the same", async () => {
    const result = await checkLock([
      { holder: null },
      { action: "release", state: { holder: null, grants: 0 } },
    ]);
    expect(result.status).toBe("success");
  });

  it("rejects a call that the model changes the state in, where the state stays the same", async () => {
    const result = await checkLock([
      { waiting: [] },
      { action: 'enqueue("a")', state: { waiting: [] } },
    ]);
    expect(result.status).toBe("trace-mismatch");
    expect(result.mismatch).toMatchObject({
      step: 1,
      reason: "action",
      action: 'enqueue("a")',
      state: { waiting: [] },
      message:
        'The action enqueue("a") doesn\'t lead from step 0 of the trace to step 1. The closest that the spec comes: enqueue("a") reaches waiting = {"a"}.',
    });
  });

  it("reports the first state that isn't initial", async () => {
    const result = await checkLock([{ holder: "a" }, { holder: "a" }]);
    expect(result.status).toBe("trace-mismatch");
    expect(result.mismatch).toEqual({
      step: 0,
      reason: "initial-state",
      state: { holder: "a" },
      action: undefined,
      message:
        "Step 0 of the trace isn't an initial state of the spec. The closest that the spec comes: an initial state has holder = Null.",
      trace: [],
    });
  });

  it("reports the first step that no call reaches, with the behavior before it", async () => {
    const result = await checkLock([
      { holder: null },
      { waiting: ["a"] },
      { holder: "a" },
      { holder: "b" },
      { holder: null },
    ]);
    expect(result.status).toBe("trace-mismatch");
    expect(result.mismatch?.step).toBe(3);
    expect(result.mismatch?.reason).toBe("transition");
    expect(result.mismatch?.message).toContain(
      "No step of the spec leads from step 2 of the trace to step 3.",
    );
    expect(result.mismatch?.trace.map((step) => formatValue(step.state.holder))).toEqual([
      "Null",
      "Null",
      '"a"',
    ]);
    expect(result.violation).toBeUndefined();
  });

  it("reports an invariant that a state of the trace violates, apart from a mismatch", async () => {
    const grant = [{ waiting: ["a"] }, { holder: "a" }, { holder: null }];
    const result = await checkLock([
      { holder: null },
      ...grant,
      ...grant,
      ...grant,
      { holder: "b" },
    ]);
    expect(result.status).toBe("invariant-violation");
    expect(result.violation?.name).toBe("isBounded");
    expect(result.violation?.trace).toHaveLength(9);
    expect(result.violation?.trace.at(-1)?.state.grants).toBe(3);
    expect(result.mismatch).toBeUndefined();
  });

  it("follows only the action that a step names, so another export that throws doesn't matter", async () => {
    const spec = await compile({
      source: `let count = 0;
export const add = () => { if (count < 2) count += 1; };
let task: { run: () => void } | undefined;
export const crash = () => { count = 2; task!.run(); };`,
      fileName: "crash.tla.ts",
    });
    const named = await check({ ...spec, trace: [{ count: 0 }, { action: "add" }] });
    expect(named.status).toBe("success");
    const unnamed = await check({ ...spec, trace: [{ count: 0 }, { count: 1 }] });
    expect(unnamed.status).toBe("error");
    expect(unnamed.failure?.message).toContain("crash throws");
  });

  it("accepts an unchanged state for a call whose argument its guard leaves out", async () => {
    const spec = await compile({
      source: `const users = new Set<string>(["x"]);
export const add = (user: "x" | "y") => { users.add(user); };
export const remove = (user: string) => { if (!users.has(user)) return; users.delete(user); };`,
      fileName: "users.tla.ts",
    });
    const result = await check({
      ...spec,
      trace: [
        { users: ["x"] },
        { action: "remove", state: { users: ["x"] } },
        { action: "add", state: { users: ["y", "x"] } },
        { action: "remove", state: { users: ["y"] } },
      ],
    });
    expect(result.status).toBe("success");
  });

  it("says which variables a model has where a step holds another", async () => {
    await expect(checkLock([{ holder: null, owner: "a" }])).rejects.toThrow(
      'Step 0 of the trace holds "owner", which isn\'t a variable of the spec. Its variables are holder, waiting, grants.',
    );
  });

  it("compares each kind of value that a program holds", async () => {
    const spec = await compile({
      source: `
class Point { x = 1; y = 2; }
const point = new Point();
const byName = new Map<string, number>([["a", 1], ["b", 2]]);
const byNumber = new Map<number, string>([[5, "five"]]);
const nested = { items: [{ id: 1, tags: new Set(["t"]) }], missing: undefined, none: null };
const mixed = new Set<unknown>([1, "1"]);
let ratio = 1.5; let large = 5000000000; let big = 3n; let accent = "é";
let none: number | undefined;
let empty: number[] = [];
let count = 0;
export const step = () => {
  if (count > 0) return;
  count += 1;
  byName.clear();
  byNumber.clear();
  nested.items.pop();
  mixed.clear();
};`,
      fileName: "values.tla.ts",
    });
    const state = {
      point: { x: 1, y: 2 },
      byName: new Map([
        ["b", 2],
        ["a", 1],
      ]),
      byNumber: new Map([[5, "five"]]),
      nested: { items: [{ id: 1, tags: new Set(["t"]) }], missing: undefined, none: null },
      mixed: new Set([1, "1"]),
      ratio: 1.5,
      large: 5000000000,
      big: 3n,
      accent: "é",
      none: undefined,
      empty: [],
      count: 0,
    };
    expect((await check({ ...spec, trace: [state] })).mismatch?.message).toBeUndefined();
    const json = {
      byName: { a: 1, b: 2 },
      byNumber: { 5: "five" },
      nested: { items: [{ id: 1, tags: ["t"] }], none: null },
    };
    expect((await check({ ...spec, trace: [json] })).mismatch?.message).toBeUndefined();
    const wrong = [
      { point: { x: 1 } },
      { point: { x: 1, y: 2, z: 3 } },
      { byName: { a: 1 } },
      { nested: { items: [], none: null } },
      { none: null },
      { count: "0" },
      { empty: [0] },
      { accent: "e" },
      { ratio: 1 },
    ];
    for (const step of wrong) {
      expect((await check({ ...spec, trace: [step] })).status).toBe("trace-mismatch");
    }
  });
});

describe("a value of a TypeScript model and a text that looks like it", () => {
  const VALUES = `
let fraction = 1.5; let fractionText = "1.5";
let large = 5000000000; let largeText = "5000000000";
let big = 3n; let bigText = "3n";
let zero = -0; let zeroText = "-0";
let notNumber = NaN; let notNumberText = "NaN";
let none = null; let noneText = "null";
let missing = undefined; let missingText = "undefined";
let yes = true; let yesText = "true";
let accent = "é"; let accentText = "'\\\\u00E9'";
let empty = {}; let emptyText = "{}";
let object = { a: 1.5, b: "2n" }; let objectText = "{ a: 1.5, b: '2n' }";
let array = [1, 2]; let arrayText = "[ 1, 2 ]";
let map = new Map<unknown, unknown>([[1.5, 2n]]); let mapText = "Map(1) { 1.5 => 2n }";
let set = new Set<unknown>([1.5]); let setText = "Set(1) { 1.5 }";
let inObject = { value: 1.5, text: "1.5" };
let inArray = [2n, "2n"];
let inMap = new Map<unknown, unknown>([["key", 1.5], ["text", "1.5"]]);
let inKeys = new Map<unknown, unknown>([[1.5, "number"], ["1.5", "string"]]);
let inSet = new Set<unknown>([NaN, "NaN"]);
let count = 0;
export const step = () => {
  count = 1 - count;
};
`;

  const RIGHT = {
    fraction: 1.5,
    fractionText: "1.5",
    large: 5000000000,
    largeText: "5000000000",
    big: 3n,
    bigText: "3n",
    zero: -0,
    zeroText: "-0",
    notNumber: NaN,
    notNumberText: "NaN",
    none: null,
    noneText: "null",
    missing: undefined,
    missingText: "undefined",
    yes: true,
    yesText: "true",
    accent: "é",
    accentText: "'\\u00E9'",
    empty: {},
    emptyText: "{}",
    object: { a: 1.5, b: "2n" },
    objectText: "{ a: 1.5, b: '2n' }",
    array: [1, 2],
    arrayText: "[ 1, 2 ]",
    map: new Map([[1.5, 2n]]),
    mapText: "Map(1) { 1.5 => 2n }",
    set: new Set([1.5]),
    setText: "Set(1) { 1.5 }",
    inObject: { text: "1.5", value: 1.5 },
    inArray: [2n, "2n"],
    inMap: new Map<string, unknown>([
      ["text", "1.5"],
      ["key", 1.5],
    ]),
    inKeys: new Map<unknown, string>([
      ["1.5", "string"],
      [1.5, "number"],
    ]),
    inSet: new Set(["NaN", NaN]),
  };

  const WRONG = {
    fraction: "1.5",
    fractionText: 1.5,
    large: "5000000000",
    largeText: 5000000000,
    big: "3n",
    bigText: 3n,
    zero: "-0",
    zeroText: -0,
    notNumber: "NaN",
    notNumberText: NaN,
    none: "null",
    noneText: null,
    missing: "undefined",
    missingText: undefined,
    yes: "true",
    yesText: true,
    accent: "'\\u00E9'",
    accentText: "é",
    empty: "{}",
    emptyText: {},
    object: "{ a: 1.5, b: '2n' }",
    objectText: { a: 1.5, b: "2n" },
    array: "[ 1, 2 ]",
    arrayText: [1, 2],
    map: "Map(1) { 1.5 => 2n }",
    mapText: new Map([[1.5, 2n]]),
    set: "Set(1) { 1.5 }",
    setText: new Set([1.5]),
    inObject: { text: "1.5", value: "1.5" },
    inArray: ["2n", "2n"],
    inMap: new Map([
      ["text", 1.5],
      ["key", 1.5],
    ]),
    inKeys: new Map<unknown, string>([
      [1.5, "string"],
      ["1.5", "number"],
    ]),
    inSet: new Set(["NaN"]),
  };

  const compileValues = () => compile({ source: VALUES, fileName: "values.tla.ts" });

  it("accepts each value of the right type", async () => {
    const result = await check({ ...(await compileValues()), trace: [RIGHT, RIGHT] });
    expect(result.mismatch?.message).toBeUndefined();
    expect(result.status).toBe("success");
  });

  it("rejects each value of the other type", async () => {
    const result = await check({ ...(await compileValues()), trace: [WRONG] });
    expect(result.status).toBe("trace-mismatch");
    const message = result.mismatch?.message ?? "";
    expect(Object.keys(WRONG).filter((name) => !message.includes(` ${name} = `))).toEqual([]);
  });

  describe("in a file that the model imports", () => {
    const checkImported = async (values: Record<string, unknown>) =>
      check({
        ...(await compile({
          source:
            'import { read, step } from "./values.ts";\nlet turns = 0;\nexport const turn = () => { read(); step(); turns = 1 - turns; };',
          fileName: "/app/entry.tla.ts",
          files: new Map([
            [
              "/app/values.ts",
              `${VALUES}export const read = () => [${Object.keys(RIGHT).join(", ")}];`,
            ],
          ]),
        })),
        trace: [
          Object.fromEntries(
            Object.entries(values).map((entry) => [`values.${entry[0]}`, entry[1]]),
          ),
        ],
      });

    it("accepts each value of the right type", async () => {
      const result = await checkImported(RIGHT);
      expect(result.mismatch?.message).toBeUndefined();
      expect(result.status).toBe("success");
    });

    it("rejects each value of the other type", async () => {
      const result = await checkImported(WRONG);
      expect(result.status).toBe("trace-mismatch");
      const message = result.mismatch?.message ?? "";
      expect(Object.keys(WRONG).filter((name) => !message.includes(` values.${name} = `))).toEqual(
        [],
      );
      expect(message).toContain('values.fraction = "1.5" (number)');
    });
  });

  it("matches 0 with -0, which JSON writes as 0", async () => {
    const result = await check({ ...(await compileValues()), trace: [{ zero: 0 }, { count: -0 }] });
    expect(result.mismatch?.message).toBeUndefined();
    expect(result.status).toBe("success");
  });

  it("rejects each value with one element more", async () => {
    const more = {
      array: [1, 2, 3],
      set: new Set([1.5, 2]),
      map: new Map<number, unknown>([
        [1.5, 2n],
        [2, 1],
      ]),
      inMap: { key: 1.5, text: "1.5", more: 1 },
      object: { a: 1.5, b: "2n", c: 0 },
    };
    const result = await check({ ...(await compileValues()), trace: [more] });
    expect(result.status).toBe("trace-mismatch");
    const message = result.mismatch?.message ?? "";
    expect(Object.keys(more).filter((name) => !message.includes(` ${name} = `))).toEqual([]);
  });
});

describe("an object of a TypeScript model whose keys don't show what it holds", () => {
  const OBJECTS = `
class Account { #balance = 1; id = 7; }
class Meter { id = 7; #read() { return this.id; } read() { return this.#read(); } }
let date = new Date(0); let pattern = /a/; let boxed = Object(1);
let pending = Promise.resolve(1); let weak = new WeakMap(); let buffer = new ArrayBuffer(2);
let account: object = new Account(); let inside = { at: [new Date(0)] };
let meter: object = new Meter(); let failure = new Error("full");
let count = 0;
export const step = () => {
  count = 1 - count;
};
`;

  const checkObjects = async (state: Record<string, unknown>) =>
    check({ ...(await compile({ source: OBJECTS, fileName: "objects.tla.ts" })), trace: [state] });

  it("matches nothing, and the message says what tla-ts can't compare", async () => {
    const result = await checkObjects({
      date: {},
      pattern: {},
      boxed: {},
      pending: {},
      weak: {},
      buffer: {},
      account: { id: 7 },
      inside: { at: [{}] },
    });
    expect(result.status).toBe("trace-mismatch");
    expect(result.mismatch?.message.split("an initial state has ")[1]).toBe(
      [
        "date = <<>> (tla-ts can't compare a Date)",
        "pattern = <<>> (tla-ts can't compare a RegExp)",
        "boxed = <<>> (tla-ts can't compare an object of class number)",
        "pending = <<>> (tla-ts can't compare an object of class promise)",
        "weak = <<>> (tla-ts can't compare an object of class weakMap)",
        "buffer = <<>> (tla-ts can't compare an object of class arrayBuffer)",
        "account = [id |-> 7] (tla-ts can't compare an object with a private field)",
        "inside = [at |-> <<<<>>>>] (tla-ts can't compare a Date).",
      ].join(", "),
    );
  });

  it("matches an instance without private fields and an error by their keys", async () => {
    const result = await checkObjects({ meter: { id: 7 }, failure: {} });
    expect(result.mismatch?.message).toBeUndefined();
    expect(result.status).toBe("success");
  });
});

describe("a trace of a TLA+ spec", () => {
  it("keeps every state that agrees with the steps so far", async () => {
    const result = await checkQueue([
      { log: [] },
      { state: { log: [2] }, action: "Receive" },
      { action: "Finish" },
      { log: [2, 1], pending: [3] },
    ]);
    expect(result.status).toBe("success");
    expect(result.distinctStates).toBe(7);
  });

  it("compares model values by name and null with Null", async () => {
    const result = await checkQueue([
      { current: null, pending: new Set([2, 1]) },
      { current: { id: 1, by: null } },
      { current: { id: 1, by: "w2" } },
    ]);
    expect(result.status).toBe("success");
    const other = await checkQueue([{ current: "Null" }]);
    expect(other.status).toBe("trace-mismatch");
  });

  it("rejects a step that depends on two choices that exclude each other", async () => {
    const result = await checkQueue([{ pending: [1, 2] }, { log: [3] }]);
    expect(result.mismatch).toMatchObject({ step: 1, reason: "transition" });
  });

  it("lets a step without an action change nothing, and not a step that names one", async () => {
    expect((await checkQueue([{ log: [] }, { log: [] }])).status).toBe("success");
    const named = await checkQueue([{ log: [] }, { state: { log: [] }, action: "Finish" }]);
    expect(named.mismatch).toMatchObject({
      step: 1,
      reason: "action",
      message:
        "The action Finish doesn't lead from step 0 of the trace to step 1. Finish can't happen after step 0.",
    });
  });

  it("reports an invariant violation with a step for each step of the trace", async () => {
    const result = await checkQueue([
      { log: [] },
      { log: [1] },
      { log: [1] },
      { log: [1, 2] },
      { log: [1, 2, 3] },
    ]);
    expect(result.status).toBe("invariant-violation");
    expect(result.violation?.name).toBe("Short");
    expect(result.violation?.trace.map((step) => formatValue(step.state.log))).toEqual([
      "<<>>",
      "<<1>>",
      "<<1>>",
      "<<1, 2>>",
      "<<1, 2, 3>>",
    ]);
  });

  it("ignores a CONSTRAINT, which bounds the search and not the spec", async () => {
    const result = await check({
      source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\nInit == x = 0\nNext == x' = x + 1\nSmall == x < 1\n====`,
      config: "INIT Init\nNEXT Next\nCONSTRAINT Small",
      trace: [{ x: 0 }, { x: 1 }, { x: 2 }, { x: 3 }],
    });
    expect(result.status).toBe("success");
  });

  it("reports an evaluation error with the behavior before it", async () => {
    const result = await check({
      source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\nInit == x = 0\nNext == x' = IF x = 1 THEN x + "a" ELSE x + 1\n====`,
      config: "INIT Init\nNEXT Next",
      trace: [{ x: 0 }, { x: 1 }, { x: 2 }],
    });
    expect(result.status).toBe("error");
    expect(result.failure?.message).toContain("Cannot cast");
    expect(result.failure?.trace.map((step) => step.state.x)).toEqual([0, 1]);
  });

  it("reports a false assumption", async () => {
    const result = await check({
      source: `---- MODULE M ----\nVARIABLE x\nASSUME FALSE\nInit == x = 0\nNext == x' = x\n====`,
      config: "INIT Init\nNEXT Next",
      trace: [{ x: 0 }],
    });
    expect(result.status).toBe("assumption-violation");
  });

  it.each([
    ["{1, 2}", [2, 1], "success"],
    ["{1, 2}", [1, 1], "trace-mismatch"],
    ["{1, 2}", new Set([1, 2, 3]), "trace-mismatch"],
    ["<<1, 2>>", [1, 2], "success"],
    ["<<1, 2>>", [2, 1], "trace-mismatch"],
    ["<<1, 2>>", new Set([1, 2]), "trace-mismatch"],
    ["1..3", [3, 2, 1], "success"],
    ["{}", [], "success"],
    ["<<>>", {}, "success"],
    ["{}", {}, "trace-mismatch"],
    ["[a |-> 1]", { a: 1 }, "success"],
    ["[a |-> 1]", { a: 1, b: undefined }, "success"],
    ["[a |-> 1]", { a: 1, b: 2 }, "trace-mismatch"],
    ["[i \\in {3, 5} |-> i]", { 3: 3, 5: 5 }, "success"],
    ["<<1, 2>> :> 3", new Map([[[1, 2], 3]]), "success"],
    ["TRUE", true, "success"],
    ["TRUE", "TRUE", "trace-mismatch"],
    ["-1", -1, "success"],
    ["0", -0, "success"],
    ['"1"', 1, "trace-mismatch"],
    ['"1.5"', 1.5, "trace-mismatch"],
    ['"3n"', 3n, "trace-mismatch"],
    ['"[ 1, 2 ]"', [1, 2], "trace-mismatch"],
  ])("compares %s with %o: %s", async (init, observed, status) => {
    expect((await checkVariable(init, observed)).status).toBe(status);
  });
});

describe("the forms of a step", () => {
  const checkNames = (trace: Trace, variables: string) =>
    check({
      source: `---- MODULE M ----\nVARIABLES ${variables}\nInit == ${variables
        .split(", ")
        .map((name) => `${name} = 0`)
        .join(" /\\ ")}\nMove == ${variables
        .split(", ")
        .map((name) => `${name}' = 1`)
        .join(" /\\ ")}\nNext == Move\n====`,
      config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
      trace,
    });

  it("reads variables named state or action as variables where the spec has them", async () => {
    const both = await checkNames(
      [
        { state: 0, action: 0 },
        { state: 1, action: 1 },
      ],
      "state, action",
    );
    expect(both.status).toBe("success");
    const plain = await checkNames([{ state: 0 }, { state: 2 }], "state, y");
    expect(plain.mismatch).toMatchObject({ step: 1, state: { state: 2 } });
    const wrapped = await checkNames(
      [{ state: 0 }, { state: { state: 1 }, action: "Move" }],
      "state, y",
    );
    expect(wrapped.status).toBe("success");
  });

  it.each<[string, Trace, string]>([
    [
      "an unknown variable",
      [{ x: 0 }, { x: 1, typo: 2 }],
      'Step 1 of the trace holds "typo", which isn\'t a variable of the spec. Its variables are x. A step is an object of variables, or { state, action }.',
    ],
    ["an unknown variable in state", [{ state: { typo: 2 } }], 'Step 0 of the trace holds "typo"'],
    ["a variable beside action", [{ x: 0 }, { x: 1, action: "Move" }], 'holds "action"'],
    ["an unknown action", [{ x: 0 }, { action: "Jump" }], "Its actions are Move."],
    ["an action on the first step", [{ action: "Move" }], "no action reaches an initial state"],
    ["an action that isn't a string", [{ x: 0 }, { action: 1 }], "isn't a string"],
    ["a state that isn't an object", [{ state: 1 }], "isn't an object of variables"],
    [
      "a value that no spec holds",
      [{ x: () => 0 }],
      "The variable x in step 0 of the trace holds a function",
    ],
    ["a Date", [{ x: { at: new Date(0) } }], "holds a Date"],
    ["no steps", [], "The trace holds no steps"],
  ])("rejects %s", async (_name, trace, message) => {
    const checked = check({
      source: "---- MODULE M ----\nVARIABLE x\nInit == x = 0\nMove == x' = 1\nNext == Move\n====",
      config: "INIT Init\nNEXT Next",
      trace,
    });
    await expect(checked).rejects.toThrow(TlaTraceError);
    await expect(checked).rejects.toThrow(message);
  });

  it("rejects a value that holds itself", async () => {
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    await expect(checkVariable("0", cyclic)).rejects.toThrow("holds itself");
  });
});

describe("a trace of a model that imports files", () => {
  const files = new Map([
    [
      "/app/store.ts",
      `export let stock = 2;
export const orders = { open: 0, names: [] as string[] };
const seen = new Set<string>();
export const take = (name: string) => {
  if (stock === 0) return;
  stock -= 1;
  orders.open += 1;
  orders.names.push(name);
  seen.add(name);
};
`,
    ],
  ]);
  const checkShop = async (trace: Trace, entry = "") => {
    const spec = await compile({
      source: `import { orders, take } from "./store.ts";
${entry}
export const buy = (name: "a" | "b") => take(name);
export const isFew = () => orders.open < 2;
`,
      fileName: "/app/shop.tla.ts",
      files,
    });
    return check({ ...spec, trace });
  };

  it("follows the variables of an imported file, exported or not", async () => {
    const result = await checkShop([
      { "store.stock": 2, "store.orders": { open: 0, names: [] } },
      { action: "buy", state: { "store.stock": 1, "store.seen": ["b"] } },
    ]);
    expect(result.status).toBe("success");
  });

  it("follows them next to the variables of the model's own file", async () => {
    const entry = "let visits = 0; export const visit = () => { if (visits < 2) visits += 1; };";
    const steps = [
      { visits: 0, "store.stock": 2 },
      { visits: 1, "store.stock": 2 },
    ];
    expect((await checkShop(steps, entry)).status).toBe("success");
    const result = await checkShop([steps[0], { visits: 1, "store.stock": 1 }], entry);
    expect(result.mismatch).toMatchObject({ step: 1, reason: "transition" });
  });

  it("rejects a value that the imported file can't hold, and shows the one it holds", async () => {
    const result = await checkShop([{ "store.stock": 2 }, { "store.stock": 0 }]);
    expect(result.mismatch?.message).toContain('buy("a") reaches store.stock = 1.');
    expect(result.mismatch?.trace[0].state).toMatchObject({ "store.stock": 2 });
  });

  it("checks the invariants, and keeps an edited config", async () => {
    const steps = [{ "store.stock": 2 }, { "store.stock": 1 }, { "store.stock": 0 }];
    expect((await checkShop(steps)).violation?.name).toBe("isFew");
    const generated = await compile({
      source:
        'import { take } from "./store.ts";\nexport const buy = (name: "a" | "b") => take(name);\nexport const isFew = (): boolean => false;',
      fileName: "/app/shop.tla.ts",
      files,
    });
    const config = generated.config.replace("INVARIANT isFew\n", "");
    expect(config).not.toBe(generated.config);
    expect((await check({ ...generated, config, trace: steps })).status).toBe("success");
  });

  it("lists every variable where a step names another", async () => {
    await expect(checkShop([{ stock: 2 }])).rejects.toThrow(
      "Its variables are store.stock, store.orders, store.seen.",
    );
  });

  it("stops at an imported variable where the compiled program was edited", async () => {
    const spec = await compile({
      source:
        'import { take } from "./store.ts";\nlet visits = 0;\nexport const buy = () => { take("a"); visits = 1; };',
      fileName: "/app/shop.tla.ts",
      files,
    });
    const edits = [
      { source: `${spec.source}\n` },
      { loadModule: (name: string) => spec.loadModule(name) },
      { preparedModules: [...spec.preparedModules] },
    ];
    for (const edit of edits) {
      for (const stock of [2, 7]) {
        await expect(
          check({ ...spec, ...edit, trace: [{ visits: 0, "store.stock": stock }] }),
        ).rejects.toThrow("tla-ts can't compare the variables of imported files here");
      }
      const own = await check({ ...spec, ...edit, trace: [{ visits: 0 }, { visits: 2 }] });
      expect(own.status).toBe("trace-mismatch");
    }
  });

  it("compares an imported variable where the config was edited", async () => {
    const spec = await compile({
      source:
        'import { take } from "./store.ts";\nlet visits = 0;\nexport const buy = () => { take("a"); visits = 1; };\nexport const isUnvisited = () => visits === 0;',
      fileName: "/app/shop.tla.ts",
      files,
    });
    const config = spec.config.replace("INVARIANT isUnvisited\n", "");
    expect(config).not.toBe(spec.config);
    const checkSteps = (stock: number, edit: { config?: string }) =>
      check({
        ...spec,
        ...edit,
        trace: [{ visits: 0 }, { visits: 1, "store.stock": stock }],
      });
    expect((await checkSteps(1, {})).status).toBe("invariant-violation");
    expect((await checkSteps(1, { config })).status).toBe("success");
    const wrong = await checkSteps(7, { config });
    expect(wrong.status).toBe("trace-mismatch");
    expect(wrong.mismatch?.message).toContain("store.stock = 1");
  });

  it("leaves the states of a check without a trace as they were", async () => {
    const spec = await compile({
      source:
        'import { stock, take } from "./store.ts";\nexport const buy = () => take("a");\nexport const isStocked = () => stock > 1;',
      fileName: "/app/shop.tla.ts",
      files,
    });
    const result = await check(spec);
    expect(Object.keys(result.violation?.trace[0].state ?? {})).toEqual(["heap"]);
  });
});

describe("a trace of values that TLA+ has no form for", () => {
  const source = `
let total = { amount: 1n, unit: "é" };
let byName = new Map<string, bigint>([["ä", 1n], ["b", 2n]]);
const seen = new Set<string>();
const points = new Set<{ x: number }>([{ x: 1 }, { x: 1 }]);
let list: (bigint | string)[] = ["ü", 5n];
let self: { value: bigint; next?: unknown } = { value: 1n };
export const add = (name: "é" | "ü") => {
  if (seen.has(name)) return;
  seen.add(name);
  total = { amount: total.amount + 1n, unit: name };
  points.clear(); byName = new Map(); list = []; self = { value: 2n };
};`;
  const checkValues = async (state: Record<string, unknown>) =>
    (
      await check({
        ...(await compile({ source, fileName: "values.tla.ts" })),
        trace: [state],
      })
    ).status;

  it.each<[string, Record<string, unknown>]>([
    ["properties in another order", { total: { unit: "é", amount: 1n } }],
    [
      "the entries of a Map in another order",
      {
        byName: new Map([
          ["b", 2n],
          ["ä", 1n],
        ]),
      },
    ],
    ["an object for a Map", { byName: { b: 2n, ä: 1n } }],
    ["an array for a Set of equal objects", { points: [{ x: 1 }, { x: 1 }] }],
    ["an array in order", { list: ["ü", 5n] }],
    ["a key without a value", { self: { value: 1n, next: undefined } }],
  ])("accepts %s", async (_name, state) => {
    expect(await checkValues(state)).toBe("success");
  });

  it.each<[string, Record<string, unknown>]>([
    ["another BigInt", { total: { unit: "é", amount: 2n } }],
    ["a number for a BigInt", { total: { unit: "é", amount: 1 } }],
    ["a string for a BigInt", { total: { unit: "é", amount: "1n" } }],
    ["another string", { total: { unit: "e", amount: 1n } }],
    ["a missing property", { total: { amount: 1n } }],
    ["one property too many", { total: { unit: "é", amount: 1n, extra: 1 } }],
    ["a missing entry", { byName: { b: 2n } }],
    ["one element of two equal ones", { points: [{ x: 1 }] }],
    ["an array in another order", { list: [5n, "ü"] }],
  ])("rejects %s", async (_name, state) => {
    expect(await checkValues(state)).toBe("trace-mismatch");
  });

  it("accepts a Set of such strings in any order", async () => {
    const spec = await compile({ source, fileName: "values.tla.ts" });
    const trace = [{ seen: [] }, { seen: ["é"] }, { seen: ["ü", "é"] }];
    expect((await check({ ...spec, trace })).status).toBe("success");
    expect((await check({ ...spec, trace: [trace[0], { seen: ["é", "ü"] }] })).status).toBe(
      "trace-mismatch",
    );
  });
});

describe("the level and Trace in Next as it follows a trace", () => {
  const states = [{ x: 0 }, { x: 1 }, { x: 2 }, { x: 3 }];
  const followTrace = async (next: string, trace: Trace) => {
    const prints: string[] = [];
    const result = await check({
      source: `---- MODULE M ----\nEXTENDS Naturals, Sequences, TLC, TLCExt\nVARIABLE x\nInit == x = 0\nNext == ${next}\n====`,
      config: "INIT Init\nNEXT Next",
      trace,
      onPrint: (text) => prints.push(text),
    });
    return { status: result.status, prints };
  };
  const printLevels = `PrintT(<<x, TLCGet("level"), TLCGet("level")'>>)`;

  it.each([
    `(x = 0 => TLCGet("level") = 2)`,
    `TLCGet("level") = x + 2`,
    `TLCGet("level")' = x + 1`,
    "Len(Trace) = x + 2",
  ])("rejects a step that %s rules out", async (condition) => {
    const next = `x' = x + 1 /\\ ${condition}`;
    expect((await followTrace(next, states)).status).toBe("trace-mismatch");
    expect((await followTrace(next, [{ x: 0 }, { state: { x: 1 }, action: "Next" }])).status).toBe(
      "trace-mismatch",
    );
  });

  it.each([
    `TLCGet("level") = x + 1`,
    `TLCGet("level")' = TLCGet("level") + 1`,
    "Trace' = Append(Trace, [x |-> x'])",
  ])("accepts the steps that %s allows, also after a mismatch", async (condition) => {
    const next = `x' = x + 1 /\\ ${condition}`;
    expect((await followTrace(next, [{ x: 0 }, { x: 7 }])).status).toBe("trace-mismatch");
    expect((await followTrace(next, states)).status).toBe("success");
  });

  it("gives every successor of a state the same level", async () => {
    expect(
      await followTrace(`x' \\in {x + 1, x + 2} /\\ ${printLevels}`, states.slice(0, 3)),
    ).toEqual({
      status: "success",
      prints: ["<<0, 1, 2>>", "<<0, 1, 2>>", "<<1, 2, 3>>", "<<1, 2, 3>>"],
    });
  });

  it("counts a repeated state of the given trace in the level and in Trace", async () => {
    expect(
      await followTrace(`x' = x + 1 /\\ PrintT(<<TLCGet("level"), Len(Trace), Len(Trace')>>)`, [
        { x: 0 },
        { x: 0 },
        { x: 1 },
        { x: 1 },
      ]),
    ).toEqual({ status: "success", prints: ["<<1, 1, 2>>", "<<2, 2, 3>>", "<<3, 3, 4>>"] });
  });
});
