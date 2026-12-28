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
      "Its variables are holder, waiting, grants. A TypeScript model has the variables that its own file declares, not those of a file it imports.",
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
