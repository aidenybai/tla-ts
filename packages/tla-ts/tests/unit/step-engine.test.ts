import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { constants, createContext, runInContext, runInNewContext } from "node:vm";
import { afterAll, describe, expect, it, onTestFinished } from "vite-plus/test";
import { createRuntime } from "../../src/runtime";
import { getStandardOperators } from "../../src/standard-modules";
import {
  createShape,
  findRecordKey,
  getNumber,
  insertRecordKey,
  lookup,
} from "../../src/step-engine/heap";
import {
  applyFunction,
  combineFunctions,
  createFunction,
  createRecord,
  createSortedFunction,
  getEntryContribution,
  getValueFingerprint,
  getValueHash,
  stringToUnits,
  TextUnits,
  updateFunction,
  type FunctionValue,
  type Value,
} from "../../src/values";
import { DIST_CLI } from "./cli-harness";
import { countStatesInNode } from "./node-paths";
import { createStepEngineHarness, getCounts } from "./step-engine-harness";
import type { EngineResult, Mode } from "./step-engine-harness";

const harness = createStepEngineHarness();
const checkModel = harness.checkModel;
const checkTest262Script = harness.checkTest262Script;
const checkSloppyScript = harness.checkSloppyScript;

const getEntries = (result: EngineResult, hook: string) =>
  result.entries.find((entry) => entry[0] === hook)?.[1] ?? 0;

const getAssumedEntries = (result: EngineResult) =>
  getEntries(result, "AssumedOf") + getEntries(result, "FlaggedOf");

const getCallEntries = (result: EngineResult) =>
  getEntries(result, "ProgramCallCode") +
  getAssumedEntries(result) +
  getEntries(result, "ActionCall");

const getNativeFallbacks = (result: EngineResult) =>
  result.fallbacks.filter((entry) => entry[0].startsWith("native: "));

describe("runs a model's calls of program code natively", () => {
  const getSource = (most: number) =>
    `let count = 0;
const make = (value: number) => ({ value, next: () => make(value + 1) });
export const tick = (n: 0 | 1) => {
  const item = make(count + n).next();
  if (item.value > ${most}) throw new Error("too far: " + item.value);
  count = item.value;
  return count;
};
`;

  it("agrees with JS.tla", async () => {
    const native = await checkModel(getSource(3), "differential");
    expect(getCallEntries(native)).toBeGreaterThan(0);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(3), "off")));
    expect(getCounts(await checkModel(getSource(3), "on"))).toEqual(getCounts(native));
  });

  it("keeps no native heap once a check ends", async () => {
    const native = await checkModel(getSource(3), "default");
    expect(getCallEntries(native)).toBeGreaterThan(0);
    expect(native.isHeapKept).toBe(false);
  });

  it("stops where a call throws, as JS.tla does", async () => {
    const native = await checkModel(getSource(2), "differential");
    expect(getCallEntries(native)).toBeGreaterThan(0);
    expect(native.status).toBe("error");
    expect(native.message).toContain("too far: 3");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(2), "off")));
  });
});

describe("checks what a function returns against its declared return type natively", () => {
  const getSource = (missed: (held: string, other: string) => string) => `class Box {
  readonly value: number;
  constructor(value: number) {
    this.value = value;
  }
  read(): number {
    return this.value;
  }
}
type Shape = { kind: "circle"; radius: number } | { kind: "square"; side: number };
const counted = {
  get size(): number {
    return 1;
  },
};
export const kindOf = (flag: boolean): number | string => (flag ? 1 : ${missed('"one"', "true")});
export const literal = (flag: boolean): "on" | 0 => (flag ? "on" : ${missed("0", '"off"')});
export const shape = (flag: boolean): Shape =>
  flag ? { kind: "circle", radius: 1 } : ${missed('{ kind: "square", side: 2 }', '{ kind: "square", side: "2" }')};
export const both = (flag: boolean): { a: number } & { b: string } =>
  flag ? { a: 1, b: "b" } : ${missed('{ a: 2, b: "c" }', "{ a: 2 }")};
export const lengthOf = (flag: boolean): { length: number } => (flag ? "abc" : ${missed("[1, 2]", "5")});
export const list = (flag: boolean): number[] => (flag ? [1, 2] : ${missed("[]", '["1"]')});
export const pair = (flag: boolean): [string, number] => (flag ? ["a", 1] : ${missed('["b", 2]', '["b", 2, 3]')});
export const boxed = (flag: boolean): Box => (flag ? new Box(1) : ${missed("new Box(2)", "{ value: 2 }")});
export const call = (flag: boolean): (() => number) => (flag ? () => 1 : ${missed("() => 2", "2")});
export const sized = (flag: boolean): { size: number } => (flag ? counted : { size: 2 });
export const proxied = (flag: boolean): { size: number } => new Proxy(flag ? counted : { size: 2 }, {});
export const proxiedList = (flag: boolean): number[] => new Proxy(flag ? [1] : [], {});
`;
  const HELD = getSource((held) => held);
  const MISSED = getSource((_held, other) => `(${other} as any)`);

  it("agrees with JS.tla where every value is of its declared type, deciding each natively", async () => {
    const native = await checkModel(HELD, "differential");
    expect(getAssumedEntries(native)).toBeGreaterThan(0);
    expect(getEntries(native, "ReturnedOf")).toBe(0);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(HELD, "off")));
  });

  it("agrees with JS.tla where a value of each kind of type is outside it", async () => {
    const native = await checkModel(MISSED, "differential");
    expect(getAssumedEntries(native)).toBeGreaterThan(0);
    expect(getEntries(native, "ReturnedOf")).toBeGreaterThanOrEqual(9);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(MISSED, "off")));
  });

  it.each([
    [
      "function",
      "FlaggedOf",
      1,
      `export const held = async (flag: boolean): Promise<number> => (flag ? 1 : 2);
export const missed = async (flag: boolean): Promise<number> => (flag ? 1 : ("2" as any));
`,
    ],
    [
      "arrow function in an object",
      "FlaggedOf",
      1,
      `const store = { load: async (flag: boolean): Promise<number> => (flag ? 1 : ("2" as any)) };
export const load = store.load;
`,
    ],
    [
      "method",
      "ConvertedStep",
      0,
      `export class Loader {
  async load(flag: boolean): Promise<number> {
    return flag ? 1 : ("2" as any);
  }
}
`,
    ],
  ])("settles an async %s's promise natively", async (_title, hook, missed, source) => {
    const native = await checkModel(source, "differential");
    expect(getEntries(native, hook)).toBeGreaterThan(0);
    expect(getEntries(native, "ReturnedOf")).toBe(missed);
    expect(getNativeFallbacks(native)).toEqual([]);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(source, "off")));
  });
});

describe("constructs the class instances that a parameter can hold natively", () => {
  const THROWS = {
    declarations: `export class Half {
  value: number;
  constructor(twice: 0 | 1 | 2 | 4) {
    if (twice % 2 === 1) throw new RangeError("odd " + twice);
    this.value = twice / 2;
  }
}
let total = 0;
`,
    getSource: (most: number) => `export const add = (half: Half) => {
  total = (total + half.value) % 3;
  if (total > ${most}) throw new Error("too far: " + total);
};
`,
    calls: ["add(new Half(0))", "add(new Half(2))", "add(new Half(4))"],
    read: "total",
  };
  const READS_CLOCK = {
    declarations: `export class Ticket {
  count: number;
  openedAt: number;
  constructor(count: 1 | 2) {
    this.count = count;
    this.openedAt = Date.now();
  }
}
let total = 0;
`,
    getSource: (most: number) => `export const add = (ticket: Ticket) => {
  if (ticket.openedAt >= 0) total = (total + ticket.count) % 4;
  if (total > ${most}) throw new Error("too far: " + total);
};
`,
    calls: ["add(new Ticket(1))", "add(new Ticket(2))"],
    read: "total",
  };

  it.each([
    ["throws", THROWS, 2],
    ["reads the clock", READS_CLOCK, 3],
  ])("agrees with Node and JS.tla where a constructor %s", async (_title, model, most) => {
    const source = model.declarations + model.getSource(most);
    const native = await checkModel(source, "differential");
    expect(native.status).toBe("success");
    expect(getEntries(native, "Construct")).toBeGreaterThan(0);
    expect(getNativeFallbacks(native)).toEqual([]);
    expect(native.distinct).toBe(countStatesInNode(source, model.calls, model.read));
    expect(getCounts(native)).toEqual(getCounts(await checkModel(source, "off")));
  });

  it.each([
    ["throws", THROWS, 1],
    ["reads the clock", READS_CLOCK, 2],
  ])("stops where a call throws after a constructor %s", async (_title, model, most) => {
    const source = model.declarations + model.getSource(most);
    const native = await checkModel(source, "differential");
    expect(getEntries(native, "Construct")).toBeGreaterThan(0);
    expect(native.message).toContain(`too far: ${most + 1}`);
    expect(() => countStatesInNode(source, model.calls, model.read)).toThrow(
      `too far: ${most + 1}`,
    );
    expect(getCounts(native)).toEqual(getCounts(await checkModel(source, "off")));
  });

  it("agrees with Node and JS.tla where a constructor draws a random number", async () => {
    const getSource = (type: string) => `export class Draw {
  count: number;
  value: number;
  constructor(count: 1 | 2) {
    this.count = count;
    this.value = Math.random();
  }
}
export const read = (draw: Draw) => {
  if (typeof draw.value !== "${type}") throw new Error("drew a " + typeof draw.value);
  return draw.count;
};
`;
    const calls = ["read(new Draw(1))", "read(new Draw(2))"];
    const native = await checkModel(getSource("number"), "differential");
    expect(native.message).toBeUndefined();
    expect(native.status).toBe("success");
    expect(getEntries(native, "Construct")).toBeGreaterThan(0);
    expect(getNativeFallbacks(native)).toEqual([]);
    expect(countStatesInNode(getSource("number"), calls, "0")).toBe(1);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource("number"), "off")));
    const wrong = await checkModel(getSource("string"), "differential");
    expect(wrong.message).toContain("drew a number");
    expect(() => countStatesInNode(getSource("string"), calls, "0")).toThrow("drew a number");
    expect(getCounts(wrong)).toEqual(getCounts(await checkModel(getSource("string"), "off")));
  });
});

describe("runs a TypeScript check's program code natively by default", () => {
  const source = `let count = 0;
export const tick = (n: 0 | 1) => {
  count = [count, n].reduce((total, item) => total + item, 1);
  if (count > 3) throw new Error("too far: " + count);
  return count;
};
`;

  it("agrees with JS.tla", async () => {
    const native = await checkModel(source, "default");
    expect(getCallEntries(native)).toBeGreaterThan(0);
    expect(native.message).toContain("too far: 4");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(source, "off")));
  });
});

describe("runs an action's call and the jobs and tasks it leaves natively", () => {
  const getSource = (settled: string) =>
    `const log: string[] = [];
export const step = (n: 0 | 1) => {
  if (log.length >= 6) log.length = 0;
  const before = log.length === 0 ? "none" : log[log.length - 1];
  if (before !== "none" && !before.startsWith("${settled}")) throw new Error("step after " + log.join(" "));
  log.push("sync" + n);
  Promise.resolve(n).then((value) => log.push("job" + value));
  setTimeout(() => log.push("task" + n), 0);
  return log.length;
};
`;
  const runNode = (settled: string) =>
    spawnSync(
      process.execPath,
      [
        "--input-type=module-typescript",
        "-e",
        `${getSource(settled)}step(0);\nsetTimeout(() => step(1), 1);`,
      ],
      { encoding: "utf8" },
    );

  it("agrees with Node and JS.tla", async () => {
    expect(runNode("task").status).toBe(0);
    const native = await checkModel(getSource("task"), "differential");
    expect(native.status).toBe("success");
    expect(getEntries(native, "ActionCall")).toBeGreaterThan(0);
    expect(native.fallbacks).toEqual([]);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource("task"), "off")));
  });

  it("stops where Node and JS.tla stop on another order", async () => {
    expect(runNode("job").stderr).toContain("Error: step after sync0 job0 task0");
    const native = await checkModel(getSource("job"), "differential");
    expect(getEntries(native, "ActionCall")).toBeGreaterThan(0);
    expect(native.message).toContain("step after sync0 job0 task0");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource("job"), "off")));
  });
});

describe("awaits the promise that an action's call returns natively", () => {
  const getSource = (most: number) =>
    `const names = ["zero", "one", "two"];
let count = 0;
const load = async (): Promise<number> => count;
export const add = (by: 0 | 1): Promise<number> =>
  load().then((value) => {
    const next = value + by;
    if (next > ${most}) names[next].trim();
    count = next % 3;
    return count;
  });
`;
  const runNode = (most: number) =>
    spawnSync(
      process.execPath,
      [
        "--input-type=module-typescript",
        "-e",
        `${getSource(most)}for (let index = 0; index < 6; index++) await add(1);`,
      ],
      { encoding: "utf8" },
    );

  it("agrees with Node and JS.tla", async () => {
    expect(runNode(3).status).toBe(0);
    const native = await checkModel(getSource(3), "differential");
    expect(native.status).toBe("success");
    expect(getEntries(native, "ActionCall")).toBeGreaterThan(0);
    expect(getNativeFallbacks(native)).toEqual([]);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(3), "off")));
  });

  it("stops where Node and JS.tla stop on a promise that rejects", async () => {
    expect(runNode(2).stderr).toContain("reading 'trim'");
    const native = await checkModel(getSource(2), "differential");
    expect(getEntries(native, "ActionCall")).toBeGreaterThan(0);
    expect(native.message).toContain("reading 'trim'");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(2), "off")));
  });
});

describe("settles a call of a CommonJS module's export", () => {
  const directory = mkdtempSync(join(tmpdir(), "tla-ts-step-engine-"));
  afterAll(() => rmSync(directory, { recursive: true, force: true }));

  it.each([
    ["returns a promise that rejects", 'Promise.reject(new Error("offline"))'],
    ["leaves a promise rejected", '[void Promise.reject(new Error("offline"))]'],
    ["returns a number", "2"],
  ])("agrees with JS.tla where it %s", async (_title, returned) => {
    const path = join(directory, "load.cjs");
    const source = `exports.load = (/** @type {boolean} */ flag) => (flag ? 1 : ${returned});\n`;
    writeFileSync(path, source);
    const native = await checkModel(source, "differential", path);
    expect(getAssumedEntries(native)).toBeGreaterThan(0);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(source, "off", path)));
  });
});

describe("runs a loop's iterations natively", () => {
  const getSource = (most: number) =>
    `const items = [1, 2, 3];
let total = 0;
for (const item of items) total += item;
export const sum = (n: 0 | 1) => {
  let count = 0;
  for (let index = 0; index < 3; index++) count += index;
  for (const key in { a: 1, b: 2 }) count += key.length;
  while (count < ${most}) count++;
  if (count > 5) throw new Error("too many: " + count);
  return count + total + n;
};
`;

  it("agrees with JS.tla without running a loop in it", async () => {
    const native = await checkModel(getSource(5), "differential");
    expect(native.crossings.filter((entry) => entry[0].startsWith("Loop"))).toEqual([]);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(5), "off")));
  });

  it("stops where a loop counts too far, as JS.tla does", async () => {
    const native = await checkModel(getSource(6), "differential");
    expect(native.message).toContain("too many: 6");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(6), "off")));
  });
});

describe("updates a property through its reference", () => {
  it("evaluates a computed key once and returns the right prefix and postfix values", async () => {
    const source = `export const step = (start: 2 | 4) => {
  const position = { index: 0 };
  const items = [start, 10];
  const previous = items[position.index++]++;
  const next = --items[position.index];
  const wide = { count: 9007199254740993n };
  if (previous !== start || items[0] !== start + 1 || position.index !== 1 ||
      next !== 9 || items[1] !== 9 || wide.count-- !== 9007199254740993n ||
      ++wide.count !== 9007199254740993n) throw new Error("wrong update");
};`;
    const native = await checkModel(source, "differential");
    expect(native.message).toBeUndefined();
    expect(getCallEntries(native)).toBeGreaterThan(0);
    expect(native.crossings.some((entry) => entry[0] === "UpdateValueThen@ESRuntime")).toBe(false);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(source, "off")));
  });

  it("calls the getter and conversion in order before the setter", async () => {
    const source = `export const step = () => {
  let calls = "";
  const item = {
    get count() {
      calls += "get";
      return { valueOf() { calls += " convert"; return "12"; } };
    },
    set count(value) { calls += " set " + value; }
  };
  const old = item.count++;
  if (old !== 12 || calls !== "get convert set 13") throw new Error(calls);
};`;
    const native = await checkModel(source, "differential");
    expect(native.message).toBeUndefined();
    expect(getCounts(native)).toEqual(getCounts(await checkModel(source, "off")));
  });

  it("keeps the getter's effects when conversion throws and skips the setter", async () => {
    const source = `export const step = () => {
  let calls = "";
  const item = {
    get count() { calls += "get"; return Symbol(); },
    set count(value) { calls += " set"; }
  };
  try { --item.count; } catch (error) {
    if (error instanceof TypeError) throw new Error("calls: " + calls + ".");
  }
};`;
    const native = await checkModel(source, "differential");
    expect(native.message).toContain("calls: get.");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(source, "off")));
  });
});

describe("reads and writes properties as JS.tla does", () => {
  const getSource = (expected: number) =>
    `const base = { shared: 1, get doubled() { return this.shared * 2; } };
const frozen = Object.freeze({ fixed: 1 });
class Counter {
  count = 0;
  get next() { return this.count + 1; }
}
export const step = (n: 0 | 1) => {
  const child = Object.create(base);
  child.own = n;
  child.shared = child.shared + n;
  const counter = new Counter();
  counter.count = child.doubled;
  let isRefused = false;
  try {
    (frozen as { fixed: number }).fixed = 2;
  } catch {
    isRefused = true;
  }
  if (counter.next + (isRefused ? 1 : 0) !== ${expected} + 2 * n) throw new Error("wrong: " + counter.next);
  return counter.next;
};
`;

  it("agrees with JS.tla", async () => {
    const native = await checkModel(getSource(4), "differential");
    expect(getCallEntries(native)).toBeGreaterThan(0);
    expect(native.status).toBe("success");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(4), "off")));
  });

  it("stops where JS.tla stops on another result", async () => {
    const native = await checkModel(getSource(5), "differential");
    expect(native.message).toContain("wrong: 3");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(5), "off")));
  });
});

describe("reads an array JS.tla made natively", () => {
  const getSource = (most: number) =>
    `import { apply } from "./apply.ts";
export const map = (self: 0 | 1 | 2, f: (a: 0 | 1 | 2) => 0 | 1 | 2) => {
  const result = apply(self, f);
  if (self + result > ${most}) throw new Error("too far: " + (self + result));
  return result;
};
`;
  const directory = mkdtempSync(join(tmpdir(), "tla-ts-step-engine-"));
  writeFileSync(
    join(directory, "apply.ts"),
    "export const apply = (self: number, f: (a: number) => number) => f(self);\n",
  );
  afterAll(() => rmSync(directory, { recursive: true, force: true }));
  const fileName = join(directory, "spec.ts");

  it("agrees with JS.tla without falling back to it", async () => {
    const native = await checkModel(getSource(4), "differential", fileName);
    expect(getCallEntries(native)).toBeGreaterThan(0);
    expect(native.status).toBe("success");
    expect(native.fallbacks.filter((entry) => entry[0].includes("lazy"))).toEqual([]);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(4), "off", fileName)));
  });

  it("stops where JS.tla stops on another result", async () => {
    const native = await checkModel(getSource(3), "differential", fileName);
    expect(native.message).toContain("too far: 4");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(3), "off", fileName)));
  });
});

describe("writes a closure's bindings natively and reads the others from JS.tla's", () => {
  const getSource = (most: number) =>
    `const make = () => {
  let first = 0;
  let second = 10;
  const third = 100;
  return (n: 0 | 1) => {
    first = (first + 1 + n) % 4;
    if (n === 1) second = 30 - second;
    if (first + second + third > ${most}) throw new Error("too far: " + (first + second + third));
    return first + third;
  };
};
const advance = make();
export const step = (n: 0 | 1) => advance(n);
`;

  it("agrees with JS.tla", async () => {
    const native = await checkModel(getSource(123), "differential");
    expect(getCallEntries(native)).toBeGreaterThan(0);
    expect(native.status).toBe("success");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(123), "off")));
  });

  it("stops where JS.tla stops on another result", async () => {
    const native = await checkModel(getSource(112), "differential");
    expect(native.message).toContain("too far: 122");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(112), "off")));
  });
});

describe("keeps each state's objects and bindings as its step left them", () => {
  const getSource = (most: number) =>
    `const box: { items: number[]; total: number } = { items: [], total: 0 };
let calls = 0;
const count = (() => {
  let sum = 0;
  return (n: number) => (sum += 2 * n);
})();
export const add = (n: 1 | 2) => {
  calls++;
  const sum = count(n);
  box.items.push(n);
  box.total += n;
  if (box.items.length > 2) box.items.shift();
  if (calls > ${most}) throw new Error("too many: " + box.items.join(",") + " " + box.total + " " + sum);
  return box.total + sum;
};
`;

  it("agrees with JS.tla across steps from a shared state", async () => {
    const native = await checkModel(getSource(3), "default");
    expect(getCallEntries(native)).toBeGreaterThan(0);
    expect(native.distinct).toBeGreaterThan(8);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(3), "off")));
  });

  it("stops where JS.tla stops on another result", async () => {
    const native = await checkModel(getSource(2), "differential");
    expect(native.message).toContain("too many: 1,1 3 6");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(2), "off")));
  });
});

describe("compares the state before and after a checked call that writes to an older object", () => {
  it.each([
    [
      "finds the states where the older object refers to one the call made",
      `const makeKeeper = () => {
  const kept = new Map<string, { size: number }>();
  return (size: number) => {
    const before = kept.get("last")?.size ?? 0;
    kept.set("last", { size });
    return before;
  };
};
const keep = makeKeeper();
export const swap = (size: 1 | 2): number => keep(size);
`,
      3,
    ],
    [
      "finds no state where a WeakMap gains only a key that the call made",
      `const cache = new WeakMap<object, number>();
export const count = (size: 1 | 2): number => {
  const key = { size };
  cache.set(key, size);
  return cache.get(key) ?? 0;
};
`,
      0,
    ],
  ])("%s", async (_title, source, distinct) => {
    const native = await checkModel(source, "on");
    expect(native).toMatchObject({ status: "success", distinct });
    expect(getCounts(native)).toEqual(getCounts(await checkModel(source, "off")));
  });

  describe.each(["on", "differential"] as const)(
    "in a model with state, as a check that must change nothing, in the %s mode",
    (mode) => {
      const getSource = (declared: string, body: string) =>
        `${declared}
let count = 0;
export const add = () => {
  count = (count + 1) % 3;
};
export const measure = (text: "a" | "b"): number => {
  ${body}
};
`;

      it("stops where the call changes an older object", async () => {
        const source = getSource("const words = /a/g;", "words.test(text);\n  return text.length;");
        const native = await checkModel(source, mode);
        expect(getAssumedEntries(native)).toBeGreaterThan(0);
        expect(native.message).toContain(
          "tla-ts can't check measure as a function that changes nothing: its call changes the program's state",
        );
        expect(getCounts(native)).toEqual(getCounts(await checkModel(source, "off")));
      });

      it.each([
        [
          "gives a WeakMap an entry for a key that it made",
          "const cache = new WeakMap<object, number>();",
          "const key = { text };\n  cache.set(key, text.length);\n  return cache.get(key) ?? 0;",
        ],
        [
          "only makes objects",
          "",
          "const parts = [{ text }, { text }];\n  parts.push({ text });\n  return parts.length;",
        ],
      ])("passes where the call %s", async (_title, declared, body) => {
        const source = getSource(declared, body);
        const native = await checkModel(source, mode);
        expect(getAssumedEntries(native)).toBeGreaterThan(0);
        expect(native).toMatchObject({ status: "success", distinct: 3 });
        expect(getCounts(native)).toEqual(getCounts(await checkModel(source, "off")));
      });
    },
  );
});

describe("shares property buckets across steps", () => {
  it("keeps writes on both sides of a bucket boundary local to each step", async () => {
    const source = `const scores = { 0: 0, 99: 0, 100: 0, 199: 0, last: 0 };
export const step = (next: 1 | 2) => {
  if (scores[0] !== scores.last || scores[99] !== scores[100] ||
      scores[100] !== scores.last || scores[199] !== 0) throw new Error("stale score");
  scores[0] = next;
  scores.last = next;
  scores[99] = next;
  scores[100] = next;
};`;
    const native = await checkModel(source, "differential");
    expect(getCallEntries(native)).toBeGreaterThan(0);
    expect(native.status).toBe("success");
    expect(native.distinct).toBeGreaterThan(2);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(source, "off")));
  });

  it("keeps the earlier keys when a step deletes and reinserts a property", async () => {
    const source = `const items = { 1: 0, 200: 1, left: 0, right: 1 };
export const step = (remove: "left" | "right") => {
  const keys = Object.keys(items).join();
  if (keys !== "1,200,left,right" && keys !== "1,200,right,left") throw new Error(keys);
  const value = items[remove];
  delete items[remove];
  delete items[200];
  if (200 in items || remove in items || items[1] !== 0) throw new Error("delete");
  items[200] = 1;
  items[remove] = value;
  if (items.left !== 0 || items.right !== 1 || Object.keys(items)[3] !== remove) throw new Error("value");
};`;
    const native = await checkModel(source, "differential");
    expect(getCallEntries(native)).toBeGreaterThan(0);
    expect(native.status).toBe("success");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(source, "off")));
  });
});

describe("runs a module's top level natively", () => {
  const getSource = (most: number) =>
    `const table: Record<string, number> = {};
for (const name of ["a", "b", "c"]) table[name] = name.charCodeAt(0);
class Point {
  x: number;
  constructor(x: number) {
    this.x = x;
  }
}
const origin = new Point(table.a - 97);
if (Object.keys(table).length > ${most}) throw new Error("too many keys");
export const read = (key: "a" | "b") => table[key] + origin.x;
`;

  it("agrees with JS.tla", async () => {
    const native = await checkModel(getSource(3), "differential");
    expect(getEntries(native, "Program")).toBeGreaterThan(0);
    expect(native.crossings.filter((entry) => entry[0].endsWith("@ProgramCode"))).toEqual([]);
    expect(
      getCrossed(native, [
        "MakeConstructor",
        "DefineElementsOn",
        "NewPrivateEnvironment",
        "CreateMethodProperty",
      ]),
    ).toEqual([]);
    expect(native.status).toBe("success");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(3), "off")));
  });

  it("stops where the top level throws, as JS.tla does", async () => {
    const native = await checkModel(getSource(2), "differential");
    expect(getEntries(native, "Program")).toBeGreaterThan(0);
    expect(native.message).toContain("too many keys");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(2), "off")));
  });
});

const getCrossed = (result: EngineResult, names: string[]) =>
  result.crossings.filter((entry) => names.some((name) => entry[0].startsWith(name)));

describe("captures the script context before installing global declarations", () => {
  const getSource = (expected: number) => `
    let total = 3;
    var first = read();
    total += 2;
    if (first !== 6 || read() !== ${expected}) throw new Error("wrong binding");

    function read() { return twice(total); }
    function twice(value) { return value + value; }
  `;

  it("reads the updated binding through both hoisted functions", async () => {
    const source = getSource(10);
    expect(() => runInNewContext(source)).not.toThrow();
    const native = await checkTest262Script(source, "differential");
    expect(native.status).toBe("success");
    expect(getEntries(native, "Program compared")).toBe(1);
    expect(getNativeFallbacks(native)).toEqual([]);
    expect(getCounts(native)).toEqual(getCounts(await checkTest262Script(source, "off")));
  });

  it("rejects the value the functions read before the assignment", async () => {
    const source = getSource(6);
    expect(() => runInNewContext(source)).toThrow("wrong binding");
    const native = await checkTest262Script(source, "differential");
    expect(native.status).toBe("error");
    expect(native.message).toBe((await checkTest262Script(source, "off")).message);
  });
});

describe("stops where V8 may throw RangeError for an array longer than 2^27", () => {
  const LIMIT_TEXT =
    "tla-ts can't tell where V8 throws RangeError for an array longer than 134217728 with more than 8388608 elements";
  const checkStop = async (source: string) => {
    const native = await checkTest262Script(source, "differential");
    expect(native.message).toContain(LIMIT_TEXT);
    expect(native.message).toBe((await checkTest262Script(source, "off")).message);
  };

  it("stops before Array.from stores an array-like's elements, where Node throws after 11184812", () =>
    checkStop("Array.from({ length: 2 ** 27 + 1 }, (_value, index) => index);"));

  it("stops before fill stores an array's elements, where Node throws after 11184812", () =>
    checkStop("new Array(2 ** 27 + 1).fill(0);"));

  for (const length of ["2 ** 31 - 1", "2 ** 31", "2 ** 31 + 1", "2 ** 32 - 1"]) {
    it(`stops before fill stores the elements of an array of length ${length}`, () =>
      checkStop(`const items = []; items.length = ${length}; items.fill(0);`));
  }

  for (const [name, statement] of [
    ["store", "items[2 ** 27] = 0;"],
    ["length", "items.length = 2 ** 27 + 1;"],
    ["push", "items.length = 2 ** 27; items.push(0);"],
  ]) {
    it(`stops before a ${name} past 2^27 into 83886 index buckets`, async () => {
      const source = `const items = [];
        for (let index = 0; index < 83886; index++) items[index * 100] = 0;
        ${statement}`;
      expect((await checkTest262Script(source, "on")).message).toContain(LIMIT_TEXT);
    });
  }

  const getSparseSource = (expected: string) => `
    const keyless = [];
    keyless.length = 2 ** 27 + 1;
    const filled = new Array(2 ** 27 + 1).fill(1, 0, 3);
    const last = [0, 1];
    last[4294967294] = 2;
    const result = [Object.keys(keyless).length, filled[2], filled[3], last[4294967294]].join();
    if (result !== "${expected}") throw new Error(result);
  `;

  it("runs the sparse arrays past 2^27 that Node runs", async () => {
    const source = getSparseSource("0,1,,2");
    expect(() => runInNewContext(source)).not.toThrow();
    const native = await checkTest262Script(source, "differential");
    expect(native.status).toBe("success");
    expect(getCrossed(native, ["ArrayBuiltin", "DefineOwnProperty"])).toEqual([]);
    expect(getCounts(native)).toEqual(getCounts(await checkTest262Script(source, "off")));
  });

  it("rejects another result for the sparse arrays", async () => {
    const source = getSparseSource("0,1,1,2");
    expect(() => runInNewContext(source)).toThrow("0,1,,2");
    expect((await checkTest262Script(source, "differential")).status).toBe("error");
  });
});

describe("pushes past what an array inherits", () => {
  const getSource = (expected: string) => `
    let log = "";
    const plain = [0];
    log += plain.push(1) + "," + plain.push(2, 3) + "," + plain.push() + ":" + plain.join();
    Object.defineProperty(Object.prototype, "1", {
      configurable: true,
      set(value) { log += ";object " + value; },
    });
    const one = [0];
    const two = [0];
    const lengths = one.push("a") + "," + two.push("b", "c");
    log += ";" + lengths + Object.hasOwn(one, "1") + Object.hasOwn(two, "1") + two[2];
    delete Object.prototype[1];
    Object.defineProperty(Array.prototype, "1", { configurable: true, value: 0, writable: false });
    for (const target of [[0], Object.freeze([]), Object.defineProperty([], "length", { writable: false })]) {
      try { target.push("d"); } catch (error) { log += ";" + error.name + target.length; }
    }
    delete Array.prototype[1];
    if (log !== "${expected}") throw new Error(log);
  `;
  const expected =
    "2,4,4:0,1,2,3;object a;object b;2,3falsefalsec;TypeError1;TypeError0;TypeError0";

  it("calls an inherited setter and stops at a read-only index", async () => {
    const source = getSource(expected);
    expect(() => runInNewContext(source)).not.toThrow();
    const native = await checkTest262Script(source, "differential");
    expect(native.status).toBe("success");
    expect(getEntries(native, "Program compared")).toBe(1);
    expect(getCounts(native)).toEqual(getCounts(await checkTest262Script(source, "off")));
  });

  it("rejects a log that skips the inherited setter", async () => {
    const source = getSource(expected.replace(";object a", ""));
    expect(() => runInNewContext(source)).toThrow(expected);
    expect((await checkTest262Script(source, "differential")).status).toBe("error");
  });
});

describe("runs a script's typed array operations on the native heap", () => {
  const checkScript = async (source: string) => {
    expect(() => runInNewContext(source)).not.toThrow();
    const native = await checkTest262Script(source, "differential");
    expect(native.status).toBe("success");
    return native;
  };

  it("reads a view's name and byte length as JS.tla does", async () => {
    const source = `
      const buffer = new ArrayBuffer(16, { maxByteLength: 32 });
      const views = [new Uint8Array(3), new Float64Array(buffer, 8), new Uint16Array(buffer, 2, 3), new BigInt64Array(2)];
      const getText = () => views.map((view) => view[Symbol.toStringTag] + view.byteLength).join();
      const texts = [getText()];
      buffer.resize(29);
      texts.push(getText());
      buffer.resize(7);
      texts.push(getText());
      buffer.transfer();
      texts.push(getText());
      const expected = [
        "Uint8Array3,Float64Array8,Uint16Array6,BigInt64Array16",
        "Uint8Array3,Float64Array16,Uint16Array6,BigInt64Array16",
        "Uint8Array3,Float64Array0,Uint16Array0,BigInt64Array16",
        "Uint8Array3,Float64Array0,Uint16Array0,BigInt64Array16",
      ];
      if (texts.join(" ") !== expected.join(" ")) throw new Error(texts.join(" "));
    `;
    const native = await checkScript(source);
    expect(getEntries(native, "Program compared")).toBe(1);
    expect(getCounts(native)).toEqual(getCounts(await checkTest262Script(source, "off")));
  });

  it("keeps aliased views in a Map when reading the entries through JS.tla", async () => {
    const source = `
      const bytes = new Uint8Array(4);
      const alias = new Uint8Array(bytes.buffer);
      const map = new Map();
      map.set(bytes, alias);
      bytes.fill(6);
      const entries = Array.from(map);
      const view = map.get(bytes);
      view[1] = 9;
      if (entries[0][0] !== bytes || entries[0][1] !== alias || view !== alias ||
          bytes[1] !== 9 || alias[2] !== 6 || map.size !== 1) throw new Error("shared view");
    `;
    const native = await checkScript(source);
    expect(getEntries(native, "Program compared")).toBe(1);
    expect(getCounts(native)).toEqual(getCounts(await checkTest262Script(source, "off")));
  });

  const getSource = (expected: number) => `
    function write(values) {
      let total = 0;
      for (let index = 0; index < values.length; index++) {
        values[index] = 65533 + index;
        total += values[index];
      }
      return total;
    }
    const values = new Uint16Array(131);
    const total = write(values);
    if (total !== ${expected}) throw new Error("wrong sum: " + total);
  `;

  it("keeps the loop in the step engine after a global function declaration", async () => {
    const source = getSource(204730);
    const native = await checkScript(source);
    expect(getEntries(native, "Program compared")).toBe(1);
    expect(getNativeFallbacks(native)).toEqual([]);
    expect(getCrossed(native, ["GetV@", "SetV@"])).toEqual([]);
  });

  it("reports the thrown error when the expected sum is wrong", async () => {
    const source = getSource(204729);
    expect(() => runInNewContext(source)).toThrow("wrong sum: 204730");
    const native = await checkTest262Script(source, "differential");
    expect(native.status).toBe("error");
    expect(native.message).toBe((await checkTest262Script(source, "off")).message);
  });

  it("converts primitive inputs before writing the element's bytes", async () => {
    const source = `
      const values = new Int16Array(7);
      values.fill("0x11");
      values[0] = "17.0000000000000000000000000000000000000000000000000000001";
      values[1] = "  -1.25e2 ";
      values[2] = true;
      values[3] = null;
      values[4] = false;
      values[5] = "0b11";
      if (values.join() !== "17,-125,1,0,0,3,17") throw new Error("conversion");
    `;
    const native = await checkScript(source);
    expect(getCrossed(native, ["SetV@"])).toEqual([]);
  });

  it("makes a typed array from a length natively", async () => {
    const source = `
      class Samples extends Uint16Array {}
      const arrays = [Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array,
        Uint32Array, Float32Array, Float64Array, Samples].map((ArrayType) => new ArrayType(5));
      const twin = new Uint32Array(5);
      twin[4] = 7;
      const seen = [...arrays, twin, new Int32Array(-0), new Int32Array(), new Int32Array(undefined)].map(
        (array) => [array.constructor.name, array.length, array.byteLength, array.byteOffset,
          array.buffer.byteLength, array[0], array[4]].join(" "));
      const isSubclassed = Object.getPrototypeOf(arrays[9]) === Samples.prototype;
      if (seen.join() !== EXPECTED || !isSubclassed || !Object.is(new Int32Array(-0).length, 0)) {
        throw new Error("made " + seen.join());
      }
    `;
    const expected = [
      "Int8Array 5 5 0 5 0 0",
      "Uint8Array 5 5 0 5 0 0",
      "Uint8ClampedArray 5 5 0 5 0 0",
      "Int16Array 5 10 0 10 0 0",
      "Uint16Array 5 10 0 10 0 0",
      "Int32Array 5 20 0 20 0 0",
      "Uint32Array 5 20 0 20 0 0",
      "Float32Array 5 20 0 20 0 0",
      "Float64Array 5 40 0 40 0 0",
      "Samples 5 10 0 10 0 0",
      "Uint32Array 5 20 0 20 0 7",
      "Int32Array 0 0 0 0  ",
      "Int32Array 0 0 0 0  ",
      "Int32Array 0 0 0 0  ",
    ].join();
    const native = await checkScript(source.replace("EXPECTED", JSON.stringify(expected)));
    expect(getEntries(native, "Program compared")).toBe(1);
    expect(getCrossed(native, ["TypedArrayBuiltin@"])).toEqual([]);
  });

  it("leaves a typed array's other lengths and errors to JS.tla", async () => {
    const source = `
      const seen = [-1, 1.5, "3", null, Infinity, 2n].map((length) => {
        try {
          return new Uint32Array(length).length;
        } catch (error) {
          return error.constructor.name;
        }
      });
      try {
        Uint32Array(2);
      } catch (error) {
        seen.push(error.constructor.name);
      }
      seen.push(new BigInt64Array(2).byteLength);
      if (seen.join() !== "RangeError,1,3,0,RangeError,TypeError,TypeError,16") {
        throw new Error("seen " + seen.join());
      }
    `;
    await checkScript(source);
  });

  it("makes a typed array of up to 64 KB natively and leaves a longer one to JS.tla", async () => {
    const getLengthSource = (length: number) => `
      const values = new Float64Array(${length});
      values[${length - 1}] = 2;
      if (values.length !== ${length} || values.byteLength !== ${length * 8} || values[0] !== 0 ||
          values[${length - 1}] !== 2) throw new Error("made " + values.length);
    `;
    expect(getCrossed(await checkScript(getLengthSource(8192)), ["TypedArrayBuiltin@"])).toEqual(
      [],
    );
    expect(getCrossed(await checkScript(getLengthSource(8193)), ["TypedArrayBuiltin@"])).toEqual([
      ["TypedArrayBuiltin@ESRuntime", 1],
    ]);
  });

  it("makes a typed array over a buffer natively", async () => {
    const source = `
      class Samples extends Uint16Array {}
      const buffer = new ArrayBuffer(16);
      const resizable = new ArrayBuffer(8, { maxByteLength: 16 });
      const views = [new Uint8Array(buffer), new Uint8Array(buffer, 3), new Uint8Array(buffer, 3, 4),
        new Uint32Array(buffer, 4, 2), new Float64Array(buffer, 8), new Samples(buffer, 2, 1),
        new Int16Array(buffer, -0, -0), new Uint8Array(buffer, 16), new Uint8Array(buffer, 16, 0),
        new Int8Array(buffer, undefined, 1), new Uint16Array(resizable, 2, 3)];
      const seen = views.map((view) =>
        [view.constructor.name, view.length, view.byteLength, view.byteOffset].join(" "));
      views[2][1] = 9;
      const isShared = views[0][4] === 9 && views[3][0] === 9 && views[0].buffer === buffer;
      const isPlain = Object.is(views[6].byteOffset, 0) && Object.is(views[6].length, 0);
      const isSubclassed = Object.getPrototypeOf(views[5]) === Samples.prototype;
      if (seen.join() !== EXPECTED || !isShared || !isPlain || !isSubclassed) {
        throw new Error("made " + seen.join());
      }
    `;
    const expected = [
      "Uint8Array 16 16 0",
      "Uint8Array 13 13 3",
      "Uint8Array 4 4 3",
      "Uint32Array 2 8 4",
      "Float64Array 1 8 8",
      "Samples 1 2 2",
      "Int16Array 0 0 0",
      "Uint8Array 0 0 16",
      "Uint8Array 0 0 16",
      "Int8Array 1 1 0",
      "Uint16Array 3 6 2",
    ].join();
    const native = await checkScript(source.replace("EXPECTED", JSON.stringify(expected)));
    expect(getEntries(native, "Program compared")).toBe(1);
    expect(getCrossed(native, ["TypedArrayBuiltin@"])).toEqual([]);
  });

  it("leaves a buffer's other offsets, lengths and errors to JS.tla", async () => {
    const source = `
      const buffer = new ArrayBuffer(10);
      const seen = [[Uint16Array, 1], [Uint16Array, 1, 1], [Uint8Array, -1], [Uint8Array, 11],
        [Uint8Array, 11, 0], [Uint8Array, 4, 7], [Uint32Array], [Uint32Array, 4], [Uint32Array, 4, 2],
        [Uint8Array, 4, -1], [Uint8Array, 1.5, 2.5], [Uint16Array, "2", "3"], [Uint8Array, null, null],
        [Uint8Array, NaN, Infinity], [Uint8Array, 2n]].map(([ArrayType, ...place]) => {
        try {
          const view = new ArrayType(buffer, ...place);
          return [view.byteOffset, view.length].join(" ");
        } catch (error) {
          return error.constructor.name;
        }
      });
      if (seen.join() !== "RangeError,RangeError,RangeError,RangeError,RangeError,RangeError," +
        "RangeError,RangeError,RangeError,RangeError,1 2,2 3,0 0,RangeError,TypeError") {
        throw new Error("seen " + seen.join());
      }
    `;
    const native = await checkScript(source);
    expect(getCrossed(native, ["TypedArrayBuiltin@"])).toEqual([
      ["TypedArrayBuiltin@ESRuntime", 15],
    ]);
  });

  it("leaves a detached buffer and a view that follows its buffer's length to JS.tla", async () => {
    const source = `
      const detached = new ArrayBuffer(8);
      detached.transfer();
      const seen = [[], [0], [0, 0]].map((place) => {
        try {
          return new Uint8Array(detached, ...place).length;
        } catch (error) {
          return error.constructor.name;
        }
      });
      const buffer = new ArrayBuffer(8, { maxByteLength: 16 });
      const follows = new Uint8Array(buffer, 2);
      const fixed = new Uint8Array(buffer, 2, 6);
      const getSizes = () => [follows.length, follows.byteOffset, fixed.length].join(" ");
      seen.push(getSizes());
      for (const size of [12, 7]) {
        buffer.resize(size);
        seen.push(getSizes());
      }
      if (seen.join() !== "TypeError,TypeError,TypeError,6 2 6,10 2 6,5 2 0") {
        throw new Error("seen " + seen.join());
      }
    `;
    const native = await checkScript(source);
    expect(getCrossed(native, ["TypedArrayBuiltin@"])).toEqual([
      ["TypedArrayBuiltin@ESRuntime", 4],
    ]);
  });

  it("leaves a new target whose prototype runs code to JS.tla before it allocates", async () => {
    const source = `
      const seen = [];
      const make = (length, read) => {
        let reads = 0;
        const ArrayType = new Proxy(Uint8Array.bind(), {
          get(target, key) {
            if (key !== "prototype") return target[key];
            reads++;
            return read();
          },
        });
        try {
          const made = new ArrayType(length);
          seen.push([made.byteLength, Object.getPrototypeOf(made) === Int8Array.prototype, reads].join(" "));
        } catch (error) {
          seen.push([error.name, reads].join(" "));
        }
      };
      const fail = () => {
        throw new SyntaxError("prototype");
      };
      for (const length of [2, -1, 1.5, 70000, 2 ** 40, 2 ** 53]) make(length, fail);
      for (const length of [2, -1, 1.5, 70000, 2 ** 53]) make(length, () => Int8Array.prototype);
      if (seen.join() !== EXPECTED) throw new Error("seen " + seen.join());
    `;
    const expected = [
      "SyntaxError 1",
      "RangeError 0",
      "SyntaxError 1",
      "SyntaxError 1",
      "SyntaxError 1",
      "RangeError 0",
      "2 true 1",
      "RangeError 0",
      "1 true 1",
      "70000 true 1",
      "RangeError 0",
    ].join();
    const native = await checkScript(source.replace("EXPECTED", JSON.stringify(expected)));
    expect(getCrossed(native, ["TypedArrayBuiltin@"])).toEqual([
      ["TypedArrayBuiltin@ESRuntime", 11],
    ]);
  });

  it("takes the prototype from the new target and slice's class from Symbol.species", async () => {
    const source = `
      class Plain extends Int16Array {
        static get [Symbol.species]() {
          return Uint8Array;
        }
      }
      function Other() {}
      function Bare() {}
      Bare.prototype = null;
      const plain = new Plain(3);
      plain[1] = 260;
      const other = Reflect.construct(Int16Array, [2], Other);
      const bare = Reflect.construct(Int16Array, [2], Bare);
      const seen = [plain instanceof Plain, plain.slice().constructor.name, plain.slice().join(""),
        Object.getPrototypeOf(other) === Other.prototype, Object.getPrototypeOf(bare) === Int16Array.prototype];
      if (seen.join() !== "true,Uint8Array,040,true,true") throw new Error("seen " + seen.join());
    `;
    await checkScript(source);
  });

  it("shares writes across pages and views before and after calling JS.tla", async () => {
    const source = `
      const buffer = new ArrayBuffer(520);
      const bytes = new Uint8Array(buffer);
      const words = new Int16Array(buffer, 252, 5);
      const data = new DataView(buffer);
      bytes.fill(170);
      words.fill(-2);
      words[2] = 65537;
      if (data.getUint16(256, true) !== 1) throw new Error("first write");
      words[3] = -7;
      data.setUint16(260, 11, true);
      words.sort();
      if (bytes[251] !== 170 || bytes[262] !== 170 || words.join() !== "-7,-2,-2,1,11") {
        throw new Error("sorted outside the view");
      }
      if (data.getInt16(252, true) !== -7 || bytes[259] !== 0) throw new Error("alias");
    `;
    const native = await checkScript(source);
    expect(getNativeFallbacks(native)).toEqual([]);
  });

  it("sorts signed zeros, infinities and NaNs in a floating point view", async () => {
    const source = `
      const values = new Float32Array(6);
      values.fill(-0);
      values[0] = NaN;
      values[1] = Infinity;
      values[3] = 0;
      values[4] = -Infinity;
      values.sort();
      if (values[0] !== -Infinity || !Object.is(values[1], -0) || !Object.is(values[2], -0)
          || !Object.is(values[3], 0) || values[4] !== Infinity || !Number.isNaN(values[5])) {
        throw new Error("wrong order");
      }
    `;
    await checkScript(source);
  });

  it("checks bounds again after resizing, detaching and converting an object", async () => {
    const source = `
      const buffer = new ArrayBuffer(8, { maxByteLength: 20 });
      const fixed = new Uint16Array(buffer, 2, 3);
      const rest = new Uint16Array(buffer, 2);
      fixed.fill(9);
      buffer.resize(12);
      if (rest.length !== 5 || fixed.length !== 3) throw new Error("grown");
      fixed[1] = { valueOf() { buffer.resize(6); return 11; } };
      if (fixed.length !== 0 || fixed[0] !== undefined || rest[1] !== 9) throw new Error("shrunk");
      let threw = false;
      try { fixed.fill(1); } catch (error) { threw = error instanceof TypeError; }
      if (!threw) throw new Error("filled an invalid view");
      buffer.transfer();
      if (rest.length !== 0 || rest[0] !== undefined) throw new Error("detached");
    `;
    await checkScript(source);
  });

  it("keeps BigInt conversions and ordinary property names distinct from numeric indices", async () => {
    await checkScript(`
      const words = new BigInt64Array(2);
      words.fill(-2n);
      words[0] = "7";
      words.sort();
      let threw = false;
      try { words[0] = 1; } catch (error) { threw = error instanceof TypeError; }
      if (!threw || words[0] !== -2n || words[1] !== 7n) throw new Error("BigInt");

      const bytes = new Uint8Array(2);
      bytes[0] = 1;
      bytes["00"] = 2;
      bytes["9007199254740993"] = 3;
      bytes["-0"] = 4;
      if (bytes[0] !== 1 || bytes["00"] !== 2 || bytes["9007199254740993"] !== 3
          || bytes["-0"] !== undefined) throw new Error("property name");
    `);
  });

  it("respects a shadowed length, a different receiver and a custom comparator", async () => {
    const source = `
      const numbers = new Uint8ClampedArray(3);
      const other = new Uint8Array(6);
      if (Reflect.get(numbers, "length", other) !== 6) throw new Error("receiver");
      Object.defineProperty(numbers, "length", { get() { return 8; } });
      numbers[0] = 0.5;
      numbers[1] = 1.5;
      numbers[2] = 512;
      numbers.sort((left, right) => right - left);
      if (numbers.length !== 8 || numbers.join() !== "255,2,0") throw new Error("order");
    `;
    await checkScript(source);
  });
});

describe("converts a native index and argument list as the spec does", () => {
  const getSource = (expected: string) => `
    function count() {
      return 1;
    }
    const empty = new ArrayBuffer(-0);
    const view = new DataView(new ArrayBuffer(4), -0, -0);
    const thrown = [undefined, null, 1].map((list) => {
      try {
        return String(Reflect.apply(count, null, list));
      } catch (error) {
        return error.constructor.name;
      }
    });
    const seen = [Object.is(empty.byteLength, 0), Object.is(view.byteOffset, 0),
      Object.is(view.byteLength, 0), ...thrown].join();
    if (seen !== ${JSON.stringify(expected)}) throw new Error("seen " + seen);
  `;

  it("turns -0 into +0 and rejects a list that isn't an object", async () => {
    const source = getSource("true,true,true,TypeError,TypeError,TypeError");
    expect(() => runInNewContext(source)).not.toThrow();
    const native = await checkTest262Script(source, "differential");
    expect(native.status).toBe("success");
    expect(getEntries(native, "Program compared")).toBe(1);
    expect(getCounts(native)).toEqual(getCounts(await checkTest262Script(source, "off")));
  });

  it("stops where the script expects -0 and calls with no list", async () => {
    const source = getSource("false,false,false,1,1,TypeError");
    expect(() => runInNewContext(source)).toThrow(
      "seen true,true,true,TypeError,TypeError,TypeError",
    );
    const native = await checkTest262Script(source, "differential");
    expect(native.status).toBe("error");
    expect(native.message).toBe((await checkTest262Script(source, "off")).message);
  });
});

describe("runs the hooks of Node's Buffer module natively", () => {
  const getSource = (first: number) => `
    Buffer.poolSize = 0;
    let kept = Buffer.allocUnsafeSlow(300);
    let read = "";
    export const keep = (value: 0 | 1) => {
      kept = Buffer.allocUnsafeSlow(300);
      kept.fill(value, 0, 290);
      const aligned = Buffer.allocUnsafeSlow(70, 64);
      aligned.fill(value + 65);
      read = aligned.subarray(68).toString() + Buffer.from("key").toString() + kept.readUInt16LE(288);
    };
    export const isRead = () => read === "" || (kept[0] === kept[289] && read.length >= ${first});
  `;

  it("generates the same states and transitions as JS.tla", async () => {
    const native = await checkModel(getSource(6), "differential");
    expect(getEntries(native, "Program compared")).toBeGreaterThan(0);
    expect(getCounts(native)).toEqual(["success", 3, 7, undefined]);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(6), "off")));
    expect(getCrossed(native, ["ModuleBuiltin"])).toEqual([]);
  });

  it("rejects a wrong invariant", async () => {
    const native = await checkModel(getSource(7), "differential");
    expect(native.status).toBe("invariant-violation");
  });

  const getPooledSource = (length: number) => `
    let read = "";
    export const make = (size: 3 | 300) => {
      const bytes = Buffer.allocUnsafe(size);
      bytes.fill(98);
      const codes = Buffer.from([107, 101]);
      codes[0] = 75;
      read = bytes.toString() + Buffer.from("key").toString() + codes.toString() + Buffer.allocUnsafe(8, 32).fill(99).toString();
    };
    export const isRead = () => read === "" || read === "bbbkeyKecccccccc" || read.length === ${length};
  `;

  it("makes the memory of a small Buffer natively", async () => {
    const native = await checkModel(getPooledSource(313), "differential");
    expect(getEntries(native, "Program compared")).toBeGreaterThan(0);
    expect(getCounts(native)).toEqual(["success", 3, 7, undefined]);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getPooledSource(313), "off")));
    expect(getCrossed(native, ["ModuleBuiltin"])).toEqual([]);
  });

  it("rejects a wrong length of what small Buffers hold", async () => {
    const native = await checkModel(getPooledSource(312), "differential");
    expect(native.status).toBe("invariant-violation");
  });
});

describe("reads a view's place in its memory as JS.tla does", () => {
  const getSource = (setup: string, read: string, expected: string) => `
    const readView = (view: unknown, key: string, kind?: string) =>
      Reflect.apply(process.getBuiltinModule, process, ["tla-ts:view", view, key, kind]);
    const applyGetter = (view: unknown, key: string | symbol) =>
      Reflect.apply(
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Uint8Array.prototype), key)!.get!,
        view,
        [],
      );
    const getError = (run: () => unknown) => {
      try {
        return String(run());
      } catch (error) {
        return String((error as Error).name);
      }
    };
    let text = "";
    export const run = () => {
      ${setup}
      text = String(${read});
    };
    export const isExpected = () => text === "" || text === "${expected}";
  `;
  const RESIZABLE = "const buffer = new ArrayBuffer(16, { maxByteLength: 32 });";

  it.each([
    [
      "within its bounds",
      `${RESIZABLE} const view = new Uint8Array(buffer, 4, 8);`,
      '[readView(view, "byteOffset"), readView(view, "buffer") === buffer]',
      "4,true",
    ],
    [
      "out of bounds after a resize",
      `${RESIZABLE} const view = new Uint8Array(buffer, 4, 8); buffer.resize(11);`,
      'readView(view, "byteOffset")',
      "0",
    ],
    [
      "that follows its buffer's length",
      `${RESIZABLE} const view = new Uint8Array(buffer, 4); const first = readView(view, "byteOffset"); buffer.resize(3);`,
      '[first, readView(view, "byteOffset")]',
      "4,0",
    ],
    [
      "of a detached buffer",
      "const buffer = new ArrayBuffer(16); const view = new Uint8Array(buffer, 4, 0); buffer.transfer();",
      'readView(view, "byteOffset")',
      "0",
    ],
    [
      "that is a DataView",
      `${RESIZABLE} const view = new DataView(buffer, 4, 8); const first = readView(view, "byteOffset", "dataView"); buffer.resize(11);`,
      '[first, readView(view, "byteOffset")]',
      "4,0",
    ],
    [
      "of another kind",
      "const view = new Uint8Array(4);",
      '[getError(() => readView(view, "buffer", "dataView")), getError(() => readView({}, "buffer"))]',
      "TypeError,TypeError",
    ],
    [
      "whose class and prototype have other getters",
      `class Named extends Uint8Array { get byteLength() { return 99; } get [Symbol.toStringTag]() { return "Other"; } }
      const view = new Named(3);
      const plain = new Uint8Array(2);
      Object.setPrototypeOf(plain, { byteLength: 7, [Symbol.toStringTag]: "Plain", byteOffset: 5 });`,
      '[view.byteLength, view[Symbol.toStringTag], plain.byteLength, plain[Symbol.toStringTag], readView(plain, "byteOffset"), Buffer.alloc(3).equals(view)]',
      "99,Other,7,Plain,0,true",
    ],
    [
      "of every element size",
      `const kinds = [Int8Array, Uint8ClampedArray, Uint16Array, Float32Array, BigInt64Array];
      const all = kinds.map((Kind) => new Kind(3));`,
      `all.map((view) => [view[Symbol.toStringTag], view.byteLength,
        applyGetter(view, Symbol.toStringTag), applyGetter(view, "byteLength")].join("+"))`,
      "Int8Array+3+Int8Array+3,Uint8ClampedArray+3+Uint8ClampedArray+3,Uint16Array+6+Uint16Array+6,Float32Array+12+Float32Array+12,BigInt64Array+24+BigInt64Array+24",
    ],
    [
      "whose byte length follows its buffer",
      `${RESIZABLE} const follows = new Uint32Array(buffer, 4); const fixed = new Uint32Array(buffer, 4, 2);
      const getSizes = () => [follows.byteLength, fixed.byteLength,
        applyGetter(follows, "byteLength"), applyGetter(fixed, "byteLength")].join("+");
      const sizes = [getSizes()];
      for (const size of [31, 11, 3]) { buffer.resize(size); sizes.push(getSizes()); }
      buffer.transfer(); sizes.push(getSizes());`,
      "sizes",
      "12+8+12+8,24+8+24+8,4+0+4+0,0+0+0+0,0+0+0+0",
    ],
    [
      "whose getters get another receiver",
      `const others = [{}, new DataView(new ArrayBuffer(4)), Uint8Array.prototype];`,
      `others.map((other) => [getError(() => applyGetter(other, "byteLength")),
        applyGetter(other, Symbol.toStringTag)].join("+"))`,
      "TypeError+,TypeError+,TypeError+",
    ],
  ])("%s", async (_title, setup, read, expected) => {
    const source = getSource(setup, read, expected);
    const native = await checkModel(source, "differential");
    expect(getEntries(native, "Program compared")).toBeGreaterThan(0);
    expect(getCounts(native)).toEqual(["success", 2, 3, undefined]);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(source, "off")));
    const wrong = await checkModel(getSource(setup, read, `${expected}!`), "differential");
    expect(wrong.status).toBe("invariant-violation");
  });

  const getUnwritten = (size: number, body: string) => `
    let seen = -1;
    export const run = () => {
      const bytes = new Uint8Array(
        Reflect.apply(process.getBuiltinModule, process, ["tla-ts:unsafe", ${size}]),
      );
      ${body}
    };
    export const isExpected = () => seen === -1 || seen === ${size};
  `;

  it.each([
    [65536, []],
    [65537, [["ProgramCallBuiltin@ProgramCode", 2]]],
  ])("makes unwritten memory of %i bytes with the crossings %j", async (size, crossings) => {
    const source = getUnwritten(size, "seen = bytes.length;");
    const native = await checkModel(source, "default");
    expect(getCrossed(native, ["ModuleBuiltin", "ProgramCallBuiltin"])).toEqual(crossings);
    expect(getCounts(native)).toEqual(["success", 2, 3, undefined]);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(source, "off")));
  });

  it.each(["seen = bytes[7];", "bytes[6] = 1; seen = bytes[7];", "seen = bytes.indexOf(0);"])(
    "stops at a byte that nothing wrote in %s",
    async (body) => {
      const source = getUnwritten(8, body);
      for (const mode of ["default", "differential", "off"] as const) {
        const result = await checkModel(source, mode);
        expect(result.status).toBe("error");
        expect(result.message).toContain(
          "tla-ts can't read a byte of uninitialized Buffer memory, which holds what the host left there",
        );
      }
    },
  );

  it("reads a byte of unwritten memory that the program wrote", async () => {
    const body = "bytes[7] = 8; seen = bytes[7];";
    const native = await checkModel(getUnwritten(8, body), "differential");
    expect(getCounts(native)).toEqual(["success", 2, 3, undefined]);
    const wrong = await checkModel(getUnwritten(8, body.replace("= 8", "= 0")), "differential");
    expect(wrong.status).toBe("invariant-violation");
  });

  it("stops at more unwritten memory than tla-ts builds", async () => {
    const result = await checkModel(getUnwritten(2 ** 33, "seen = bytes.length;"), "default");
    expect(result.status).toBe("error");
    expect(result.message).toContain(
      "tla-ts can't build an ArrayBuffer of more than 67108864 bytes",
    );
  });
});

describe("keeps typed array pages private to each successor", () => {
  const source = `
    let values = new Uint16Array(130);
    export const change = (value: 0 | 1) => {
      if (values[128] === value) return;
      values[128] = value;
      values[1] = value;
      if (values[1] !== values[128]) throw new Error("different pages");
    };
  `;

  it("generates the same states and transitions as JS.tla", async () => {
    const native = await checkModel(source, "differential");
    expect(native.status).toBe("success");
    expect(native.distinct).toBe(2);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(source, "off")));
  });
});

describe("makes a module's context natively", () => {
  const source = `import { start } from "./lib.ts";
var count = start;
function bump(by: number) {
  count = (count + by) % 3;
  return count;
}
class Counter {
  #total = start;
  add(by: number) {
    this.#total = (this.#total + by) % 2;
    return this.#total;
  }
}
const counter = new Counter();
export const step = (n: 0 | 1) => [bump(n + 1), counter.add(n)].join();
`;
  const library = "export const start = 0;\n";
  const directory = mkdtempSync(join(tmpdir(), "tla-ts-step-engine-"));
  writeFileSync(join(directory, "lib.ts"), library);
  afterAll(() => rmSync(directory, { recursive: true, force: true }));
  const fileName = join(directory, "spec.ts");

  it("agrees with Node and JS.tla without crossing into ModuleContext", async () => {
    const node = spawnSync(
      process.execPath,
      [
        "--input-type=module-typescript",
        "-e",
        `${source.replace('import { start } from "./lib.ts";', library)}console.log(step(0), step(1), step(1));`,
      ],
      { encoding: "utf8" },
    );
    expect(node.stdout.trim()).toBe("1,0 0,1 2,0");
    const native = await checkModel(source, "differential", fileName);
    expect(getEntries(native, "Program")).toBeGreaterThan(0);
    expect(getEntries(native, "ActionCall")).toBeGreaterThan(0);
    expect(
      native.pureCrossingSites.filter((entry) => entry[0].startsWith("ModuleContext")),
    ).toEqual([]);
    expect(native.status).toBe("success");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(source, "off", fileName)));
  });
});

describe("reads a namespace's exports, which JS.tla sorts by code units, natively", () => {
  const names = ["B", "a", "aaa", "ab", "b", "ba", "c"];
  const source = `import * as lib from "./lib.ts";
const names = ${JSON.stringify(names)} as const;
export const read = (key: 0 | 1 | 2 | 3 | 4 | 5 | 6) => {
  const value = lib[names[key]];
  if (value !== key + 1) throw new Error("wrong: " + names[key]);
  return value;
};
`;
  const library = names.map((name, index) => `export const ${name} = ${index + 1};\n`).join("");
  const directory = mkdtempSync(join(tmpdir(), "tla-ts-step-engine-"));
  writeFileSync(join(directory, "lib.ts"), library);
  afterAll(() => rmSync(directory, { recursive: true, force: true }));
  const fileName = join(directory, "spec.ts");
  const node = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `const lib = await import("data:text/javascript," + encodeURIComponent(${JSON.stringify(library)}));
console.log(${JSON.stringify(names)}.map((name) => lib[name]).join());`,
    ],
    { encoding: "utf8" },
  ).stdout.trim();

  it("agrees with Node and JS.tla without crossing into GetV", async () => {
    expect(node).toBe("1,2,3,4,5,6,7");
    const native = await checkModel(source, "differential", fileName);
    expect(getCallEntries(native)).toBeGreaterThan(0);
    expect(getCrossed(native, ["GetV"])).toEqual([]);
    expect(native.status).toBe("success");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(source, "off", fileName)));
  });
});

describe("reads a namespace's renamed, default and re-exported names natively", () => {
  const names = ["plain", "renamed", "default", "base", "again", "other", "space"];
  const source = `import * as lib from "./lib.ts";
const names = ${JSON.stringify(names)} as const;
export const read = (key: 0 | 1 | 2 | 3 | 4 | 5 | 6) => {
  const value = lib[names[key]];
  const read = typeof value === "function" ? value() : typeof value === "object" ? value.other + 1 : value;
  if (read !== key + 1) throw new Error("wrong: " + names[key]);
  return read;
};
`;
  const directory = mkdtempSync(join(tmpdir(), "tla-ts-step-engine-"));
  writeFileSync(join(directory, "base.ts"), "export const base = 4;\nexport const other = 6;\n");
  writeFileSync(
    join(directory, "lib.ts"),
    `import { base } from "./base.ts";
const hidden = 2;
export const plain = 1;
export { hidden as renamed };
export default function named() {
  return 3;
}
export { base };
export const again = base + 1;
export { other } from "./base.ts";
export * as space from "./base.ts";
`,
  );
  afterAll(() => rmSync(directory, { recursive: true, force: true }));
  const fileName = join(directory, "spec.ts");
  const node = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `const lib = await import(${JSON.stringify(pathToFileURL(join(directory, "lib.ts")).href)});
console.log([lib.plain, lib.renamed, lib.default(), lib.base, lib.again, lib.other, lib.space.other + 1].join());`,
    ],
    { encoding: "utf8" },
  ).stdout.trim();

  it("agrees with Node and JS.tla on each export's binding", async () => {
    expect(node).toBe("1,2,3,4,5,6,7");
    const native = await checkModel(source, "differential", fileName);
    expect(getCallEntries(native)).toBeGreaterThan(0);
    expect(native.status).toBe("success");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(source, "off", fileName)));
  });
});

describe("runs a call over native values", () => {
  const getSource = (most: number) =>
    `const zero = -0;
let last = 0;
export const step = (n: 0 | 1) => {
  const values = [zero, 0.1 * (n + 1), 2 ** 31 + n, Number.NaN, 1 / zero, "a\\u00e9" + n];
  let total = 0;
  for (const value of values) total += typeof value === "number" && value === value ? 1 : 0;
  for (let index = 0; index < values.length; index++) total += index;
  const tag = Object.is(values[0], -0) ? "negative zero" : "zero";
  if (total > ${most}) throw new Error(tag + " " + total);
  last = values[1] as number;
  return [tag, last, values[2], values[5]];
};
`;

  it("agrees with JS.tla", async () => {
    const native = await checkModel(getSource(20), "differential");
    expect(getCallEntries(native)).toBeGreaterThan(0);
    expect(native.status).toBe("success");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(20), "off")));
  });

  it("stops where JS.tla stops, with its message", async () => {
    const native = await checkModel(getSource(18), "differential");
    expect(native.message).toContain("negative zero 19");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(18), "off")));
  });
});

describe("constructs classes natively", () => {
  const getSource = (expected: number) =>
    `class Base {
  kind = "base";
  count: number;
  constructor(count: number) {
    this.count = count;
  }
}
class Derived extends Base {
  extra = this.count * 2;
  constructor(count: number) {
    super(count + 1);
  }
}
export const make = (n: 0 | 1) => {
  const made = new Derived(n);
  if (made.extra + made.count !== ${expected} + 3 * n) throw new Error("wrong: " + made.extra);
  return [made.kind, made.count, made.extra];
};
`;

  it("agrees with JS.tla without crossing into it", async () => {
    const native = await checkModel(getSource(3), "differential");
    expect(native.status).toBe("success");
    expect(getCrossed(native, ["NewNamedAt", "SuperCallAt", "ConstructObjectAt"])).toEqual([]);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(3), "off")));
  });

  it("stops where JS.tla stops on another result", async () => {
    const native = await checkModel(getSource(4), "differential");
    expect(native.message).toContain("wrong: 2");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(4), "off")));
  });
});

describe("keeps the position of a call through a proxy as JS.tla does", () => {
  const cases = [
    ["a call", "new Proxy(fail, {})();"],
    ["an apply trap", "new Proxy(function () {}, { apply: fail })();"],
    ["a proxy of a proxy", "new Proxy(new Proxy(fail, {}), {})();"],
    ["a new", "const Wrapped = new Proxy(Failing, {}); new Wrapped();"],
    ["a construct trap", "const Trapped = new Proxy(Failing, { construct: fail }); new Trapped();"],
    [
      "super",
      "class Derived extends new Proxy(Failing, {}) { constructor() { super(); } } new Derived();",
    ],
  ];
  for (const [name, call] of cases) {
    it(`agrees on ${name}`, async () => {
      const native = await checkTest262Script(
        `
        const errors = [];
        const fail = () => { errors.push(new Error("made")); return {}; };
        class Failing { constructor() { fail(); } }
        const run = () => { ${call} };
        run();
        if (errors.length !== 1) throw new Error("made " + errors.length);
      `,
        "differential",
      );
      expect(native.message).toBeUndefined();
      expect(native.status).toBe("success");
      expect(getEntries(native, "Program compared")).toBe(1);
      expect(
        getCrossed(native, [
          "CallObjectAt@",
          "ConstructObjectAt@",
          "Call@",
          "NewNamedAt@",
          "NewArgumentsAt@",
          "SuperCallAt@",
        ]),
      ).toEqual([]);
    });
  }
});

describe("runs the builtins a step calls most natively", () => {
  const getSource = (expected: number) =>
    `const cache = new WeakMap<object, number>();
const seen = new WeakSet<object>();
const proto = { greet: () => "hi" };
export const step = (n: 0 | 1) => {
  const key = Object.create(proto);
  cache.set(key, n + 1);
  seen.add(key);
  const merged = Object.assign({}, { a: n }, { b: cache.get(key) });
  const keys = Reflect.ownKeys(merged);
  const isAll = [1, 2, 3].every((value) => value > n);
  const total = (cache.get(key) ?? 0) + keys.length + (isAll ? 1 : 0) + (seen.has(key) ? 1 : 0);
  if (Object.getPrototypeOf(key) !== proto || !Object.hasOwn(merged, "b")) throw new Error("lost");
  if (total !== ${expected}) throw new Error("wrong: " + total);
  return total;
};
`;

  it("agrees with JS.tla without crossing into it", async () => {
    const native = await checkModel(getSource(5), "differential");
    expect(native.status).toBe("success");
    expect(
      getCrossed(native, ["WeakMapBuiltin", "WeakSetBuiltin", "ObjectBuiltin", "ReflectBuiltin"]),
    ).toEqual([]);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(5), "off")));
  });

  it("stops where JS.tla stops on another result", async () => {
    const native = await checkModel(getSource(6), "differential");
    expect(native.message).toContain("wrong: 5");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(6), "off")));
  });
});

describe("adds a WeakMap key as combineFunctions does", () => {
  const makeRef = createShape(["id", "type"]);
  const makeKey = (id: number, options: { isShaped: boolean }) =>
    options.isShaped
      ? makeRef([id, "object"])
      : createRecord([
          ["id", id],
          ["type", "object"],
        ]);
  const getIds = (keys: Value[] | undefined) => keys?.map((key) => lookup(key, "id"));
  const getMap = (holder: Value) => {
    const map = lookup(holder, "data");
    if (typeof map !== "object" || map.kind !== "Function") throw new Error("no map");
    return map;
  };
  const describeMap = (map: FunctionValue) => [
    getIds(map.domain),
    map.domain.map((key) => typeof key === "object" && key.kind === "Function" && key.writtenKeys),
    map.range,
    getIds(map.writtenKeys),
    map.flags,
    map.functionClass,
    map.shape,
    map.hash,
    map.fingerprint,
  ];

  it.each(["unhashed", "hashed", "fingerprinted", "map-hashed"])(
    "held by a %s record",
    (holding) => {
      const hold = () => {
        const map = createFunction([]);
        if (holding === "map-hashed") getValueHash(map);
        const holder = createRecord([["data", map]]);
        if (holding === "hashed") getValueHash(holder);
        if (holding === "fingerprinted") getValueFingerprint(holder);
        return holder;
      };
      let inserted: Value = hold();
      let combined: Value = hold();
      let isWrapped = false;
      for (const id of [7, 2, 10, 4, 1, 11, 5, 9, 3, 8, 0, 12, 6, 13, -1]) {
        const map = getMap(inserted);
        const key = makeKey(id, { isShaped: id % 2 === 0 });
        expect(findRecordKey(map, key)).toBe(-1);
        const written = insertRecordKey(inserted, map, key, createRecord([["value", id * 1000]]));
        const expected = combineFunctions(
          createFunction([
            [makeKey(id, { isShaped: id % 2 === 0 }), createRecord([["value", id * 1000]])],
          ]),
          getMap(combined),
        );
        inserted = updateFunction(inserted, ["data"], 0, () => written);
        combined = updateFunction(combined, ["data"], 0, () => expected);
        expect(describeMap(written)).toEqual(describeMap(expected));
        expect(describeMap(getMap(inserted))).toEqual(describeMap(getMap(combined)));
        const sum =
          map.hash +
          getEntryContribution(
            getValueHash(makeRef([id, "object"])),
            getValueHash(createRecord([["value", id * 1000]])),
          );
        isWrapped ||= map.hash !== 0 && sum !== (sum | 0);
        for (const [index, found] of written.domain.entries()) {
          const foundId = getNumber(lookup(found, "id"));
          expect(findRecordKey(written, makeKey(foundId, { isShaped: foundId % 2 !== 0 }))).toBe(
            index,
          );
          expect(findRecordKey(written, found)).toBe(written.domain.length > 8 ? index : undefined);
        }
      }
      expect(isWrapped).toBe(holding === "hashed" || holding === "fingerprinted");
    },
  );

  it("leaves the hash to the walk where an entry isn't hashed yet", () => {
    const interval: Value = { kind: "Interval", low: 1, high: 3 };
    const hold = () => {
      const holder = createRecord([["data", createFunction([[makeRef([5, "object"]), interval]])]]);
      getValueHash(holder);
      return holder;
    };
    let inserted: Value = hold();
    let combined: Value = hold();
    for (const id of [2, 9]) {
      const written = insertRecordKey(
        inserted,
        getMap(inserted),
        makeRef([id, "object"]),
        createRecord([["value", id]]),
      );
      const expected = combineFunctions(
        createFunction([[makeRef([id, "object"]), createRecord([["value", id]])]]),
        getMap(combined),
      );
      inserted = updateFunction(inserted, ["data"], 0, () => written);
      combined = updateFunction(combined, ["data"], 0, () => expected);
      expect(describeMap(written)).toEqual(describeMap(expected));
      expect(written.hash).toBe(0);
    }
  });

  it("leaves the fingerprint to the walk where an entry has none yet", () => {
    const hold = () => {
      const map = createFunction([[makeKey(1, { isShaped: true }), createRecord([["value", 1]])]]);
      getValueHash(map);
      map.fingerprint = getValueFingerprint(
        createFunction([[makeKey(1, { isShaped: true }), createRecord([["value", 1]])]]),
      );
      const holder = createRecord([["data", map]]);
      getValueFingerprint(holder);
      return holder;
    };
    const inserted = hold();
    const combined = hold();
    const written = insertRecordKey(
      inserted,
      getMap(inserted),
      makeKey(2, { isShaped: true }),
      createRecord([["value", 2]]),
    );
    const expected = combineFunctions(
      createFunction([[makeKey(2, { isShaped: true }), createRecord([["value", 2]])]]),
      getMap(combined),
    );
    expect(describeMap(getMap(updateFunction(inserted, ["data"], 0, () => written)))).toEqual(
      describeMap(getMap(updateFunction(combined, ["data"], 0, () => expected))),
    );
  });

  it("leaves a key of another shape to lookup", () => {
    const map = createFunction(
      [0, 1, 2, 3, 4, 5, 6, 7, 8].map((id) => [
        createRecord([
          ["at", id],
          ["kind", "object"],
        ]),
        id,
      ]),
    );
    expect(findRecordKey(map, makeKey(4, { isShaped: true }))).toBeUndefined();
  });

  it("leaves a key that holds a record to lookup, even where it meets itself", () => {
    const map = createFunction(
      [0, 1, 2, 3, 4, 5, 6, 7, 8].map((id) => [
        createRecord([
          ["id", id],
          ["type", createRecord([["kind", "object"]])],
        ]),
        id,
      ]),
    );
    expect(findRecordKey(map, map.domain[4])).toBeUndefined();
  });

  it("leaves a map with a key in written order to combineFunctions", () => {
    const makeWritten = createShape(["type", "id"]);
    const makeMap = () =>
      createSortedFunction(
        [
          ...[0, 1, 2, 3, 4, 5, 6, 7, 8].map((id) => makeRef([id, "object"])),
          makeWritten(["object", 9]),
        ],
        [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((id) => createRecord([["value", id]])),
      );
    const holder = createRecord([["data", makeMap()]]);
    const written = insertRecordKey(holder, getMap(holder), makeRef([-1, "object"]), 0);
    const expected = combineFunctions(createFunction([[makeRef([-1, "object"]), 0]]), makeMap());
    expect(describeMap(written)).toEqual(describeMap(expected));
  });
});

describe("finds and adds WeakMap keys natively by their object ids", () => {
  const getSource = (expected: number) =>
    `const objects = Array.from({ length: 13 }, (_value, index) => ({ index }));
const cache = new WeakMap<object, number>();
const small = new WeakMap<object, number>();
const values = objects.map(() => 0);
for (const index of [7, 2, 10, 4, 1, 11, 5, 9, 3, 8]) {
  cache.set(objects[index], index);
  values[index] = index;
}
const put = (index: number, first: number) => {
  const value = values[index] === 0 ? first : 3 - values[index];
  cache.set(objects[index], value);
  small.set(objects[index], value);
  cache.set(objects[5], 5);
  values[index] = value;
  let matched = 0;
  for (let at = 0; at < objects.length; at++) {
    const expected = values[at] === 0 ? undefined : values[at];
    if (cache.get(objects[at]) === expected && cache.has(objects[at]) === (expected !== undefined)) matched++;
    if (at % 6 === 0 && small.get(objects[at]) === expected && small.has(objects[at]) === (expected !== undefined)) matched++;
  }
  if (matched !== ${expected}) throw new Error("wrong: " + matched);
  return matched;
};
export const putOne = (n: 0 | 1 | 2) => put(n * 6, 1);
export const putTwo = (n: 0 | 1 | 2) => put(n * 6, 2);
`;

  it("agrees with JS.tla on every state without crossing into it", async () => {
    const native = await checkModel(getSource(16), "differential");
    expect(native.status).toBe("success");
    expect(getCrossed(native, ["WeakMapBuiltin"])).toEqual([]);
    const counts = getCounts(await checkModel(getSource(16), "off"));
    expect(getCounts(native)).toEqual(counts);
    expect(getCounts(await checkModel(getSource(16), "default"))).toEqual(counts);
  });

  it("stops where JS.tla stops on another result", async () => {
    const native = await checkModel(getSource(17), "differential");
    expect(native.message).toContain("wrong: 16");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(17), "off")));
  });
});

const runScript = (source: string, modes: string[], fileName = "spec.js") => {
  const directory = mkdtempSync(join(tmpdir(), "tla-ts-step-engine-"));
  writeFileSync(join(directory, fileName), source);
  const results = modes.map((mode) => {
    const result = spawnSync(
      process.execPath,
      [DIST_CLI, "-workers", "1", "-noGenerateSpecTE", fileName],
      { cwd: directory, encoding: "utf8", env: { ...process.env, TLA_TS_STEP_ENGINE: mode } },
    );
    return {
      status: result.status,
      output: (result.stdout + result.stderr)
        .split("\n")
        .filter((line) => !/^(Running|Starting|Finished)/.test(line)),
    };
  });
  rmSync(directory, { recursive: true, force: true });
  return results;
};

describe("frees what a script can't reach", () => {
  const source = `const kept = new Map();
class Counter {
  #count = 0;
  add() { return ++this.#count; }
}
const counter = new Counter();
const pending = Promise.withResolvers();
const rejected = [];
const run = async () => {
  for (let round = 0; round < 10; round++) {
    await null;
    let last;
    for (let index = 0; index < 8000; index++) last = { index };
    kept.set({ round }, () => last.index + counter.add());
    rejected.push(Promise.reject(new Error("round " + round)));
    rejected.at(-1).catch(() => {});
  }
  const sums = [...kept].map(([key, read]) => key.round + ":" + read());
  pending.resolve(sums.length);
  const reasons = await Promise.allSettled(rejected);
  throw new Error([await pending.promise, sums.at(0), sums.at(-1), reasons.at(-1).reason.message].join());
};
run();
`;

  it("keeps what jobs still use", () => {
    const [native] = runScript(source, ["on"]);
    expect(native.output.join("\n")).toContain("10,0:8000,9:8009,round 9");
  });
});

describe("keeps a loop and an assignment in separate statement blocks", () => {
  const sameFrame = `let value = 0;
export function step(enabled: boolean) {
  if (enabled) {
    for (let index = 0, end = 2; index < end; index++) value = index;
  }
  if (enabled) {
    value = 3;
  }
}
export const correct = () => value === 0 || value === 3;`;
  const differentFrames = `let value = 0;
function loop(enabled: boolean) {
  if (enabled) {
    for (let index = 0, end = 2; index < end; index++) value++;
  }
}
function assign(enabled: boolean) {
  if (enabled) {
    value = 3;
  }
}
export function step() {
  loop(true);
  assign(true);
}
export const correct = () => value === 0 || value === 3;`;

  it.each([
    { frames: "the same frame", source: sameFrame },
    { frames: "different frames", source: differentFrames },
  ])("runs the assignment after the loop in $frames", (example) => {
    const [native, off] = runScript(example.source, ["on", "off"], "spec.ts");
    expect(off.status).toBe(0);
    expect(native).toEqual(off);
  });
});

it("calls each side's own comparison from code that both sides of a condition share", () => {
  const source = `let done = 0;
let log = "";
const pick = (first: boolean, second: boolean, count: number) =>
  first ? (second && count > 1) || count > 1 : (second && count > 1) || count > 5;
export const go = () => {
  if (done === 0) {
    done = 1;
    log = \`\${pick(true, true, 3)} \${pick(false, true, 3)} \${pick(false, false, 3)}\`;
  }
};
export const isRight = () => done === 0 || log === "true true false";`;
  const [native, off] = runScript(source, ["on", "off"], "spec.ts");
  expect(off.status).toBe(0);
  expect(native).toEqual(off);
});

describe("updates a script's global bindings", () => {
  const checkScript = async (source: string) => {
    expect(() =>
      runInNewContext(`"use strict";\n${source}`, constants.DONT_CONTEXTIFY),
    ).not.toThrow();
    const native = await checkTest262Script(source, "differential");
    expect(native.status).toBe("success");
    expect(getCounts(native)).toEqual(getCounts(await checkTest262Script(source, "off")));
    return native;
  };

  const getSource = (expected: number) => `
    var index = 0;
    let total = 0;
    globalThis.total = 41;
    for (; index < 8; index++) total += index;
    if (total !== ${expected} || globalThis.index !== 8 || globalThis.total !== 41) {
      throw new Error("wrong total " + total);
    }
  `;

  it("writes var through the global object and let through the declaration record", async () => {
    const native = await checkScript(getSource(28));
    expect(getEntries(native, "Program compared")).toBe(1);
    expect(getNativeFallbacks(native)).toEqual([]);
    expect(getCrossed(native, ["GetIdentifierReference@", "GetValue@", "PutValue@"])).toEqual([]);
  });

  it("rejects the value left on the global object", async () => {
    const source = getSource(41);
    expect(() => runInNewContext(source, constants.DONT_CONTEXTIFY)).toThrow("wrong total 28");
    const native = await checkTest262Script(source, "differential");
    expect(native.status).toBe("error");
    expect(getCounts(native)).toEqual(getCounts(await checkTest262Script(source, "off")));
  });

  it("calls the setter installed by the right side after reading the old value", async () => {
    await checkScript(`
      let received = 0;
      globalThis.count = 7;
      const replace = () => {
        Object.defineProperty(globalThis, "count", { set(value) { received += value; } });
        return 3;
      };
      count += replace();
      if (received !== 10 || count !== undefined) throw new Error("missed setter");
    `);
  });

  it("throws when the right side deletes the property in strict mode", async () => {
    await checkScript(`
      globalThis.count = 7;
      let caught = false;
      try {
        count += (delete globalThis.count, 3);
      } catch (error) {
        caught = error instanceof ReferenceError;
      }
      if (!caught || "count" in globalThis) throw new Error("stale write");
    `);
  });

  it("preserves a writable property's attributes", async () => {
    await checkScript(`
      Object.defineProperty(globalThis, "count", { value: 5, writable: true });
      const before = count++;
      const after = Object.getOwnPropertyDescriptor(globalThis, "count");
      if (before !== 5 || after.value !== 6 || !after.writable || after.enumerable || after.configurable) {
        throw new Error("changed descriptor");
      }
    `);
  });

  it("checks initialization and mutability even when a property has the same name", async () => {
    await checkScript(`
      globalThis.count = 1;
      let caught = 0;
      try { count = 2; } catch (error) { if (error instanceof ReferenceError) caught++; }
      const count = 3;
      try { count++; } catch (error) { if (error instanceof TypeError) caught++; }
      if (caught !== 2 || count !== 3 || globalThis.count !== 1) throw new Error("shadowed property");
    `);
  });
});

describe("runs a script's builtins natively", () => {
  const getSource = (expected: number) =>
    `const seen = new Set();
const list = [];
let length = 0;
const add = function (value) {
  length = list.push(String(value), value);
  seen.add(this.prefix + value);
};
for (const value of [1, 2, 2, 3]) add.call({ prefix: "n" }, value);
const counts = new Map();
const key = {};
for (const value of list) counts.set(value, (counts.get(value) ?? 0) + 1);
counts.set(key, 5);
counts.set(-0, 1);
counts.set(0, counts.get(-0) + 1);
seen.add(NaN);
const found =
  counts.get(2) + counts.get(key) + counts.get(0) + (counts.has(-0) ? 1 : 0) +
  (counts.get({}) === undefined ? 1 : 0) + (seen.has(NaN) ? 1 : 0) + (seen.has("n2") ? 1 : 0) +
  (seen.has(2) ? 10 : 0) + counts.size;
const total = length + seen.size + Object.keys(list).length + Object.keys({ a: 1, b: list }).length + found;
if (total !== ${expected}) throw new Error("total " + total);
`;

  it("agrees with Node and JS.tla", () => {
    expect(spawnSync(process.execPath, ["-e", getSource(43)]).status).toBe(0);
    const [native, off] = runScript(getSource(43), ["differential", "off"]);
    expect(native.status).toBe(0);
    expect(native).toEqual(off);
  });

  it("throws where Node throws", () => {
    expect(
      spawnSync(process.execPath, ["-e", getSource(44)], { encoding: "utf8" }).stderr,
    ).toContain("Error: total 43");
    const [native, off] = runScript(getSource(44), ["differential", "off"]);
    expect(native.output).toContain("Error: total 43");
    expect(native).toEqual(off);
  });
});

describe("runs a Map's and a Set's lookups and writes natively", () => {
  it("keeps iterator positions across clear, deletion and reinsertion", async () => {
    const source = `
      const map = new Map();
      const set = new Set();
      const key = Symbol("key");
      map.set(-0, 1).set(NaN, 2).set(key, 3);
      set.add(NaN).add(-0).add(key);
      const entries = map.entries();
      const keys = set.keys();
      if (!Object.is(entries.next().value[0], 0) || !Number.isNaN(keys.next().value))
        throw new Error("first");
      map.delete(NaN);
      map.set(key, 4).set(NaN, 5);
      set.clear();
      set.add(key).add(-0).add(0);
      const next = entries.next().value;
      if (next[0] !== key || next[1] !== 4 || entries.next().value[1] !== 5 ||
          !entries.next().done || keys.next().value !== key ||
          !Object.is(keys.next().value, 0) || !keys.next().done) throw new Error("cursor");
      if (set.size !== 2 || map.size !== 3 || map.get(NaN) !== 5 ||
          !map.has(key) || set.delete(NaN) || !set.delete(key)) throw new Error("size");
    `;
    expect(spawnSync(process.execPath, ["-e", source]).status).toBe(0);
    const native = await checkTest262Script(source, "differential");
    expect(native.status).toBe("success");
    expect(getCounts(native)).toEqual(getCounts(await checkTest262Script(source, "off")));
  });

  it("reads keys by identity after a call back into JS.tla", async () => {
    const source = `
      const object = {};
      const key = Symbol("same");
      const other = Symbol("same");
      const map = new Map();
      map.set(object, "first").set(key, undefined).set(other, 0);
      const copy = Array.from(map);
      map.set(object, "last");
      map.delete(other);
      map.set(2n, "big");
      if (map.has({}) || map.has(other) || !map.has(key) || map.get(key) !== undefined ||
          map.get(object) !== "last" || map.get(1n + 1n) !== "big" ||
          copy[0][1] !== "first" || copy[2][0] !== other || map.size !== 3)
        throw new Error("keys");
    `;
    expect(spawnSync(process.execPath, ["-e", source]).status).toBe(0);
    const native = await checkTest262Script(source, "differential");
    expect(native.status).toBe("success");
    expect(getCounts(native)).toEqual(getCounts(await checkTest262Script(source, "off")));
  });

  const getSource = (expected: number) =>
    `const counts = new Map<unknown, number>();
const seen = new Set<unknown>();
const key = {};
export const step = (n: 0 | 1) => {
  counts.set(n === 0 ? -0 : key, ((counts.get(n === 0 ? 0 : key) ?? 0) + 1) % 2);
  counts.delete(n === 0 ? "gone" : NaN);
  seen.add(n === 0 ? NaN : -0);
  seen.delete(n === 0 ? 0 : NaN);
  if (n === 1 && counts.size > 1) counts.clear();
  const total = counts.size + seen.size + (counts.has(0) ? 1 : 0) + (seen.has(NaN) ? 2 : 0);
  if (total > ${expected}) throw new Error("total " + total);
  return total;
};
`;

  it("agrees with JS.tla without crossing into it", async () => {
    const native = await checkModel(getSource(6), "differential");
    expect(native.status).toBe("success");
    expect(getCrossed(native, ["MapBuiltin", "SetBuiltin"])).toEqual([]);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(6), "off")));
  });

  it("stops where JS.tla stops on another result", async () => {
    const native = await checkModel(getSource(5), "differential");
    expect(native.message).toContain("total 6");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(5), "off")));
  });
});

describe("iterates a Map and a Set in insertion order as natively written entries leave it", () => {
  const getSource = (expected: string) =>
    `const kept = new Map([["b", 1], ["a", 2]]);
const tags = new Set(["y", "x"]);
export const step = (n: 0 | 1) => {
  const map = new Map<unknown, number>([["c", 1], ["a", 2], [-0, 3], ["b", 4]]);
  const seen: unknown[] = [];
  for (const [key, value] of map) {
    seen.push(key);
    if (key === "a") {
      map.delete("b");
      map.delete("c");
      map.set("c", value + n);
    }
  }
  const set = new Set<unknown>(["z", "x", NaN]);
  set.forEach((value) => {
    seen.push(value);
    if (value === "z") {
      set.delete("x");
      set.add("y");
      set.add(NaN);
    }
  });
  kept.delete("b");
  kept.set("b", n);
  tags.delete("y");
  tags.add("y");
  seen.push(...kept.keys(), ...tags, map.size, set.size);
  map.clear();
  seen.push(map.size, map.get("a"), map.has(0));
  const text = seen.join(" ");
  if (text !== "${expected}") throw new Error(text);
  return text;
};
`;
  const runNode = (expected: string) =>
    spawnSync(
      process.execPath,
      [
        "--input-type=module-typescript",
        "-e",
        `${getSource(expected)}for (const n of [0, 1] as const) step(n);`,
      ],
      { encoding: "utf8" },
    );
  const inserted = "c a 0 c z NaN y a b x y 3 3 0  false";
  const byKey = "0 a c NaN y z a b x y 3 3 0  false";

  it("agrees with Node and JS.tla", async () => {
    expect(runNode(inserted).status).toBe(0);
    const native = await checkModel(getSource(inserted), "differential");
    expect(native.status).toBe("success");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(inserted), "off")));
  });

  it("stops where Node and JS.tla stop on entries in key order", async () => {
    expect(runNode(byKey).stderr).toContain(`Error: ${inserted}`);
    const native = await checkModel(getSource(byKey), "differential");
    expect(native.message).toContain(inserted);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(byKey), "off")));
  });
});

describe("applies a function to a list of arguments natively", () => {
  const getSource = (expected: string) =>
    `function sloppy(a) { arguments[0] = 9; return a; }
function strict(a) { "use strict"; arguments[0] = 9; return a; }
function sum(a, b, c) { return [a, b, c].map(String).join(","); }
function forward() { "use strict"; return sum.apply(this, arguments); }
function forwardSloppy(a) { a = 7; return sum.apply(this, arguments); }
let reads = 0;
const counted = { get length() { reads += 1; return 2; }, 0: "x", 1: "y" };
const holed = [1, , 3];
let thrown = "";
try { sum.apply(undefined, { length: 10000001 }); } catch (error) { thrown = error.name; }
const text = [sloppy(1), strict(1), forward(1, 2), forwardSloppy(4), sum.apply(undefined, holed),
  sum.apply(null, counted), reads, sum.apply(undefined, null), sum.apply(undefined), thrown].join(" ");
if (text !== "${expected}") throw new Error(text);
`;
  const expected =
    "9 1 1,2,undefined 7,undefined,undefined 1,undefined,3 x,y,undefined 1 undefined,undefined,undefined undefined,undefined,undefined RangeError";
  const aliased = expected.replace("9 1", "1 1");

  it("agrees with Node and JS.tla", () => {
    expect(spawnSync(process.execPath, ["-e", getSource(expected)]).status).toBe(0);
    const [native, off] = runScript(getSource(expected), ["differential", "off"]);
    expect(native.status).toBe(0);
    expect(native).toEqual(off);
  });

  it("throws where Node throws on a sloppy parameter that its arguments don't alias", () => {
    expect(
      spawnSync(process.execPath, ["-e", getSource(aliased)], { encoding: "utf8" }).stderr,
    ).toContain(`Error: ${expected}`);
    const [native, off] = runScript(getSource(aliased), ["differential", "off"]);
    expect(native.output.join("\n")).toContain(`Error: ${expected}`);
    expect(native).toEqual(off);
  });

  it("forwards a strict function's arguments without crossing into JS.tla", async () => {
    const source = `const sum = (a: number, b: number) => a + b;
function forward(_a: number, _b: number) {
  return sum.apply(undefined, arguments as unknown as [number, number]);
}
export const step = (n: 0 | 1) => {
  const total = forward(n, 1);
  if (total !== n + 1) throw new Error("total " + total);
  return total;
};
`;
    const native = await checkModel(source, "differential");
    expect(native.status).toBe("success");
    expect(getCrossed(native, ["FunctionBuiltin"])).toEqual([]);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(source, "off")));
  });
});

describe("destructures an object natively", () => {
  const getSource = (inherited: number) =>
    `const base = { inherited: 5 };
const key = Symbol.for("key");
const pick = ({ own, inherited }: { own: number; inherited: number }) => own + inherited;
export const step = (n: 0 | 1) => {
  let reads = 0;
  const source = Object.create(base, {
    counted: { get: () => ++reads, enumerable: true },
    [key]: { value: 7 },
  });
  source.own = n;
  source.nested = { inner: { deep: n + 1 }, list: [n] };
  const { own, inherited, counted, missing = 1, nested: { inner: { deep }, list: [first] }, [key]: symbolic } = source;
  var { counted: again } = source;
  let thrown = "";
  try {
    const { absent } = (n === 0 ? null : undefined) as unknown as { absent: number };
    thrown = String(absent);
  } catch (error) {
    thrown = (error as Error).constructor.name;
  }
  const text = [own, inherited, counted, missing, deep, first, symbolic, again, reads, pick(source), thrown].join(" ");
  if (text !== \`\${n} ${inherited} 1 1 \${n + 1} \${n} 7 2 2 \${n + 5} TypeError\`) throw new Error(text);
  return text;
};
`;
  const runNode = (inherited: number) =>
    spawnSync(
      process.execPath,
      [
        "--input-type=module-typescript",
        "-e",
        `${getSource(inherited)}for (const n of [0, 1] as const) step(n);`,
      ],
      { encoding: "utf8" },
    );

  it("agrees with Node and JS.tla without crossing into it", async () => {
    expect(runNode(5).status).toBe(0);
    const native = await checkModel(getSource(5), "differential");
    expect(native.status).toBe("success");
    expect(getCrossed(native, ["GetValueProperty", "BindReference"])).toEqual([]);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(5), "off")));
  });

  it("stops where Node and JS.tla stop on another result", async () => {
    expect(runNode(6).stderr).toContain("Error: 0 5 1 1 1 0 7 2 2 5 TypeError");
    const native = await checkModel(getSource(6), "differential");
    expect(native.message).toContain("0 5 1 1 1 0 7 2 2 5 TypeError");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(6), "off")));
  });
});

describe("runs iteration, declarations and operators natively", () => {
  const getSource = (expected: number) =>
    `export const step = (n: 0 | 1) => {
  function scale(value: number) {
    return value * 3;
  }
  const values = [1, 2, 3];
  let total = 0;
  for (const value of values) total += scale(value) % 4;
  const readers: (() => number)[] = [];
  for (let index = 0; index < 2; index++) readers.push(() => index);
  total += readers[1]() - readers[0]() + -(-n) - n + (!(n > 5) ? 1 : 0) + (typeof scale === "function" ? 1 : 0);
  const label = "total " + total + " of " + values.length;
  if (total !== ${expected}) throw new Error(label);
  return label;
};
`;

  it("agrees with JS.tla without crossing into it", async () => {
    const native = await checkModel(getSource(9), "differential");
    expect(native.status).toBe("success");
    expect(
      getCrossed(native, [
        "ArrayIteratorBuiltin",
        "GetIteratorNamed",
        "CreatePerIterationEnvironment",
        "InstantiateDeclarations",
        "GiveFunctionPrototype",
        "BinaryRightThen",
        "UnaryThen",
        "TypeofThen",
      ]),
    ).toEqual([]);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(9), "off")));
  });

  it("stops where JS.tla stops on another result", async () => {
    const native = await checkModel(getSource(10), "differential");
    expect(native.message).toContain("total 9 of 3");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(10), "off")));
  });
});

describe("compares a run with JS.tla once, where nothing nests it", () => {
  const source = `export const step = (n: 0 | 1) => [1, 2, 3].findLast((value) => value * 2 > n) ?? 0;
`;

  it("compares the outermost runs only", async () => {
    const native = await checkModel(source, "differential");
    expect(getEntries(native, "AssumedOf compared")).toBeGreaterThan(0);
    expect(getEntries(native, "ProgramCallCode compared")).toBeLessThan(
      getEntries(native, "ProgramCallCode"),
    );
    expect(getCounts(native)).toEqual(getCounts(await checkModel(source, "off")));
  });

  it("compares every nested run where asked", async () => {
    const native = await checkModel(source, "differential-nested");
    expect(getEntries(native, "ProgramCallCode compared")).toBe(
      getEntries(native, "ProgramCallCode"),
    );
    expect(getCounts(native)).toEqual(getCounts(await checkModel(source, "off")));
  });
});

describe.each([
  ["AssumedOf", "", "\n  "],
  ["FlaggedOf", ": number", " "],
])("tells a native answer of %s where JS.tla stops", (name, returned, space) => {
  const source = `export const step = (n: 0 | 1)${returned} => [1, 2, 3].filter((value) => value * 2 > n).length;
`;
  const start = `${name}(s, name, args, returns) ==${space}LET r ==`;
  const change: [string, string] = [
    `${start} ModelCall(s, name, args) IN`,
    `${start} Assert(FALSE, "the changed ${name} stops") IN`,
  ];

  it("stops where JS.tla runs alone", async () => {
    const off = await checkModel(source, "off", "spec.ts", change);
    expect(off.message).toContain(`the changed ${name} stops`);
  });

  it("answers where the engine runs alone", async () => {
    const native = await checkModel(source, "on", "spec.ts", change);
    expect(native.status).toBe("success");
  });

  it("reports the difference in a differential run", async () => {
    const native = await checkModel(source, "differential", "spec.ts", change);
    expect(native.message).toContain(
      `The step engine's ${name} returns a value where JS.tla stops`,
    );
    expect(native.message).toContain(`the changed ${name} stops`);
  });
});

describe("calls the methods of primitives natively", () => {
  const getSource = (expected: string) =>
    `const hex: Record<number, string> = {};
for (let index = 0; index < 20; index++) hex[index] = index.toString(16).padStart(2, "0");
const word = "Effect";
export const step = (n: 0 | 1) => {
  const label =
    hex[n + 10] + word.slice(1, 3) + word.charAt(n) + word.charCodeAt(n) + word.length + "ab"[n] +
    (word.includes("ff") ? "!" : "?") + Math.floor((n + 3) / 2) + (Number.isInteger(n) ? "i" : "f") +
    (1.5).toString(2);
  if (n === 1 && label !== "${expected}") throw new Error("wrong: " + label);
  return label;
};
`;

  it("agrees with JS.tla without crossing into it", async () => {
    const native = await checkModel(getSource("0bfff1026b!2i1.1"), "differential");
    expect(getCallEntries(native)).toBeGreaterThan(0);
    expect(native.status).toBe("success");
    expect(
      getCrossed(native, [
        "GetValue",
        "PropertyValue",
        "GetV",
        "StringBuiltin",
        "NumberBuiltin",
        "MathBuiltin",
      ]),
    ).toEqual([]);
    expect(getCounts(native)).toEqual(
      getCounts(await checkModel(getSource("0bfff1026b!2i1.1"), "off")),
    );
  });

  it("stops where JS.tla stops on another result", async () => {
    const native = await checkModel(getSource("0b"), "differential");
    expect(native.message).toContain("wrong: 0bfff1026b!2i1.1");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource("0b"), "off")));
  });
});

describe("reads a primitive's properties without making its wrapper object", () => {
  const getSource = (expected: string) =>
    `Object.defineProperty(String.prototype, "kind", { get() { return typeof this + this.length; } });
Object.defineProperty(Number.prototype, "doubled", { get() { return typeof this + this * 2; } });
export const step = (n: 0 | 1) => {
  const text = "ab" + n;
  const label = [
    text.length, text[2], text[3], text["01"], text.kind, (n + 1).doubled, (n + 0.5).toFixed(1),
    true.toString(), Symbol("s").description, Object.getPrototypeOf(text) === String.prototype,
  ].join(",");
  if (n === 1 && label !== "${expected}") throw new Error("wrong: " + label);
  return label;
};
`;

  it("agrees with Node and JS.tla", async () => {
    const expected = "3,1,,,string3,number4,1.5,true,s,true";
    const native = await checkModel(getSource(expected), "differential");
    expect(native.status).toBe("success");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(expected), "off")));
  });

  it("stops where JS.tla stops on another result", async () => {
    const native = await checkModel(getSource("3"), "differential");
    expect(native.message).toContain("wrong: 3,1,,,string3,number4,1.5,true,s,true");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource("3"), "off")));
  });

  it("copies a string's code units the same number of times however many a loop reads", () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-step-engine-"));
    onTestFinished(() => rmSync(directory, { recursive: true, force: true }));
    const getCopies = (length: number) => {
      const coverage = join(directory, `coverage-${length}`);
      writeFileSync(
        join(directory, "spec.js"),
        `const text = "x".repeat(${length}).normalize();
let hash = 0;
for (let index = 0; index < text.length; index++) hash = (hash + text.charCodeAt(index)) | 0;
if (hash !== ${length * 120}) throw new Error("hash " + hash);
`,
      );
      const result = spawnSync(
        process.execPath,
        [DIST_CLI, "-workers", "1", "-noGenerateSpecTE", "spec.js"],
        { cwd: directory, encoding: "utf8", env: { ...process.env, NODE_V8_COVERAGE: coverage } },
      );
      expect(result.status).toBe(0);
      return readdirSync(coverage)
        .flatMap((name) => JSON.parse(readFileSync(join(coverage, name), "utf8")).result)
        .flatMap(
          (script: { functions: { functionName: string; ranges: { count: number }[] }[] }) =>
            script.functions,
        )
        .filter((block) => block.functionName === "stringToUnits")
        .reduce((count, block) => count + block.ranges[0].count, 0);
    };
    const copies = getCopies(20);
    expect(copies).toBeGreaterThan(0);
    expect(getCopies(400)).toBe(copies);
  });
});

describe("multiplies 32-bit integers natively", () => {
  const getSource = (expected: string) =>
    `export const step = (n: 0 | 1) => {
  let hash = 2166136261;
  for (const char of "cn" + n) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  const label = [hash >>> 0, Math.imul(-1, 0), Math.imul(2 ** 32 + 3, -2.9), Math.imul(NaN, 5)].join(",");
  if (n === 1 && label !== "${expected}") throw new Error("wrong: " + label);
  return label;
};
`;

  it("agrees with Node and JS.tla without crossing into it", async () => {
    const native = await checkModel(getSource("965374623,0,-6,0"), "differential");
    expect(native.status).toBe("success");
    expect(getCrossed(native, ["MathBuiltin"])).toEqual([]);
    expect(getCounts(native)).toEqual(
      getCounts(await checkModel(getSource("965374623,0,-6,0"), "off")),
    );
  });

  it("stops where JS.tla stops on another result", async () => {
    const native = await checkModel(getSource("0"), "differential");
    expect(native.message).toContain("wrong: 965374623,0,-6,0");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource("0"), "off")));
  });
});

describe("parses JSON in the step engine", () => {
  it("creates a writable array of primitives without calling JSONBuiltin", async () => {
    const source = `const values = JSON.parse('[null,true,-0,"hi"]');
if (!Array.isArray(values) || values.length !== 4 || values[0] !== null ||
    !values[1] || !Object.is(values[2], -0) || values[3] !== "hi") throw new Error("values");
values[1] = JSON.parse("3.5");
if (values[1] !== 3.5) throw new Error("write");`;
    const native = await checkTest262Script(source, "differential");
    expect(native.status).toBe("success");
    expect(getEntries(native, "Program")).toBeGreaterThan(0);
    expect(getNativeFallbacks(native)).toEqual([]);
    expect(getCrossed(native, ["JSONBuiltin"])).toEqual([]);
    expect(getCounts(native)).toEqual(getCounts(await checkTest262Script(source, "off")));
  });

  it("leaves reviver source text and nested objects to JS.tla", async () => {
    const source = `const text = JSON.parse("1.00", (key, value, context) => context.source);
const list = JSON.parse('[{"value":1,"value":2}]');
if (text !== "1.00" || list[0].value !== 2) throw new Error("JSON");`;
    const native = await checkTest262Script(source, "differential");
    expect(native.status).toBe("success");
    expect(getCrossed(native, ["JSONBuiltin"])).toEqual([["JSONBuiltin@ESRuntime", 2]]);
    expect(getCounts(native)).toEqual(getCounts(await checkTest262Script(source, "off")));
  });
});

describe("runs Object's property builtins natively", () => {
  const getSource = (expected: number) =>
    `const base = { kind: "base" };
const child = Object.setPrototypeOf({ own: 1 }, base);
Object.defineProperty(child, "hidden", { value: 2, writable: true, enumerable: false, configurable: true });
Object.defineProperty(child, "hidden", { value: 3 });
Object.defineProperty(child, "fixed", { get: () => 4, enumerable: true });
const list: number[] = [1];
Object.defineProperty(list, "tag", { value: "t", enumerable: false });
export const step = (n: 0 | 1) => {
  const descriptor = Object.getOwnPropertyDescriptor(child, "hidden");
  let isRefused = false;
  try {
    Object.defineProperty(child, "fixed", { value: 5 });
  } catch {
    isRefused = true;
  }
  const total =
    (descriptor?.value ?? 0) + (Object.is(n, 0) ? 0 : 10) + (descriptor?.enumerable ? 100 : 0) +
    (child.kind === "base" ? 1 : 0) + (isRefused ? 1000 : 0) + (Object.getPrototypeOf(child) === base ? 1 : 0);
  if (total !== ${expected} + 10 * n) throw new Error("wrong: " + total);
  return total;
};
`;

  it("agrees with JS.tla without crossing into it", async () => {
    const native = await checkModel(getSource(1005), "differential");
    expect(getCallEntries(native)).toBeGreaterThan(0);
    expect(native.status).toBe("success");
    expect(getCrossed(native, ["ObjectBuiltin", "DefineOwnProperty"])).toEqual([]);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(1005), "off")));
  });

  it("stops where JS.tla stops on another result", async () => {
    const native = await checkModel(getSource(1004), "differential");
    expect(native.message).toContain("wrong: 1005");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(1004), "off")));
  });
});

describe("passes the right receiver, arguments and new target to builtins in JS.tla", () => {
  const getSource = (capture: string) => `
function read(text) {
  const pattern = new RegExp("^(.*)$", "u");
  const match = Reflect.apply(pattern.exec, pattern, [text]);
  class Box extends String {}
  const value = Reflect.construct(String, [text], Box);
  if (!(value instanceof Box) || String.prototype.valueOf.call(value) !== text) {
    throw new Error("wrong target");
  }
  return match[1];
}
if (read("a😀") !== ${JSON.stringify(capture)}) throw new Error("wrong capture");
`;

  const checkStep = (source: string, mode: Mode) =>
    checkModel(`export const step = (n: 0 | 1) => {\n${source}\nreturn n;\n};`, mode);

  it("agrees with Node and JS.tla on calls and construction", async () => {
    const source = getSource("a😀");
    expect(() => runInNewContext(source)).not.toThrow();
    const native = await checkStep(source, "differential");
    expect(getCallEntries(native)).toBeGreaterThan(0);
    expect(native.status).toBe("success");
    expect(getCounts(native)).toEqual(getCounts(await checkStep(source, "off")));
  });

  it("rejects a different capture", async () => {
    const source = getSource("a");
    expect(() => runInNewContext(source)).toThrow("wrong capture");
    const native = await checkStep(source, "differential");
    expect(native.message).toContain("wrong capture");
    expect(getCounts(native)).toEqual(getCounts(await checkStep(source, "off")));
  });
});

describe("constructs builtins natively", () => {
  const getSource = (expected: number) =>
    `const counts = new Map<string, number>();
const seen = new Set<number>();
const cache = new WeakMap<object, number>();
const marks = new WeakSet<object>();
const big = BigInt(2 ** 40);
const key = Symbol.for("tla-ts/key");
export const step = (n: 0 | 1) => {
  seen.add(n);
  seen.add(-0);
  const fresh = new Set<number>();
  fresh.add(n);
  const isSame = Symbol.for("tla-ts/key") === key;
  const made = new Map<string, number>();
  if (!isSame || big !== BigInt(${expected})) throw new Error("wrong: " + n);
  return [isSame, made === counts, fresh === seen, cache === marks];
};
`;

  it("agrees with JS.tla without crossing into it", async () => {
    const native = await checkModel(getSource(2 ** 40), "differential");
    expect(getCallEntries(native)).toBeGreaterThan(0);
    expect(native.status).toBe("success");
    expect(
      getCrossed(native, [
        "ConstructObjectAt",
        "BigIntBuiltin",
        "SymbolBuiltin",
        "SetBuiltin",
        "MapBuiltin",
        "WeakMapBuiltin",
        "WeakSetBuiltin",
      ]),
    ).toEqual([]);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(2 ** 40), "off")));
  });

  it("stops where JS.tla stops on another result", async () => {
    const native = await checkModel(getSource(2 ** 41), "differential");
    expect(native.message).toContain("wrong: 0");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(2 ** 41), "off")));
  });
});

describe("makes and sets dates natively", () => {
  const getSource = (expected: number) =>
    `const times = [
  0, -0, 1.5, -0.5, 2 ** 40 + 0.25, 1710054000000, 1730613600000.5, 8.64e15, 8.64e15 + 1,
  -8.64e15, -8.64e15 - 1, NaN, Infinity, -Infinity,
];
let index = 0;
let shown = "";
export const step = (n: 0 | 1) => {
  if (new Date(-0.5).getTime() !== ${expected}) throw new Error("wrong: " + n);
  const date = new Date(NaN);
  const set = date.setTime(times[index] - n);
  const copy = new Date(date);
  const made = new Date(times[index]);
  const fields = [made.getUTCFullYear(), made.getUTCMonth(), made.getUTCDate(), made.getUTCDay(),
    made.getUTCHours(), made.getUTCMinutes(), made.getUTCSeconds(), made.getUTCMilliseconds()];
  shown = \`\${set} \${copy.valueOf()} \${made.getTime()} \${fields}\`;
  index = (index + 1) % times.length;
};
`;

  it("agrees with JS.tla without crossing into it", async () => {
    const native = await checkModel(getSource(0), "differential");
    expect(native.status).toBe("success");
    expect(getCrossed(native, ["DateBuiltin"])).toEqual([]);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(0), "off")));
  });

  it("stops where JS.tla stops on another result", async () => {
    const native = await checkModel(getSource(-1), "differential");
    expect(native.message).toContain("wrong: 0");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(-1), "off")));
  });
});

describe("reads a date's local time as JS.tla does in the host's time zone", () => {
  const getSource = (read: string) =>
    `const times = [0, 1710054000000, 1730613600000, 8.64e15, -8.64e15, NaN];
let index = 0;
let shown = "";
export const step = () => {
  const date = new Date(times[index]);
  shown = \`\${${read}}\`;
  index = (index + 1) % times.length;
};
`;

  it.each([
    "[date.getFullYear(), date.getMonth(), date.getDate(), date.getDay(), date.getHours(), date.getMinutes(), date.getSeconds(), date.getMilliseconds()]",
    "date.getTimezoneOffset()",
  ])("agrees with JS.tla on %s", async (read) => {
    const off = getCounts(await checkModel(getSource(read), "off"));
    expect(getCounts(await checkModel(getSource(read), "on"))).toEqual(off);
    expect(getCounts(await checkModel(getSource(read), "differential"))).toEqual(off);
  });
});

describe("defines classes natively", () => {
  const getSource = (expected: number) =>
    `class Base {
  x: number;
  constructor(x: number) {
    this.x = x;
  }
  describe() {
    return \`base \${this.x}\`;
  }
}
class Derived extends Base {}
class Named extends Base {
  constructor(x: number) {
    super(x + 1);
  }
}
const Anonymous = class extends Named {};
export const step = (n: 0 | 1) => {
  const made = [new Derived(n), new Named(n), new Anonymous(n)];
  const total = made[0].x + made[1].x + made[2].x;
  const text = \`\${made[1].describe()} \${total}\`;
  if (total !== ${expected} + 3 * n) throw new Error("wrong: " + text);
  return text;
};
`;

  it("agrees with JS.tla without crossing into it", async () => {
    const native = await checkModel(getSource(2), "differential");
    expect(getCallEntries(native)).toBeGreaterThan(0);
    expect(native.status).toBe("success");
    expect(
      getCrossed(native, [
        "MakeClassConstructor",
        "ClassParents",
        "FunctionNameUnits",
        "Alloc@",
        "ToStr",
      ]),
    ).toEqual([]);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(2), "off")));
  });

  it("stops where JS.tla stops on another result", async () => {
    const native = await checkModel(getSource(1), "differential");
    expect(native.message).toContain("wrong: base 1 2");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(1), "off")));
  });
});

describe("enumerates own properties in the step engine", () => {
  const checkProperties = async (source: string) => {
    expect(() => runInNewContext(`"use strict";\n${source}`)).not.toThrow();
    const native = await checkTest262Script(source, "differential");
    expect(native.status).toBe("success");
    expect(getCounts(native)).toEqual(getCounts(await checkTest262Script(source, "off")));
    return native;
  };

  it("lists indices before names and symbols, even across property buckets", async () => {
    const native = await checkProperties(`
      const first = Symbol();
      const last = Symbol();
      const table = { z: 1, [first]: 9, 103: 3, "02": 4, 2: 2, [last]: 8, a: 5 };
      delete table.z;
      table.z = 6;
      const all = Reflect.ownKeys(table);
      if (all[5] !== first || all[6] !== last || all.length !== 7) throw Error("symbols");
      if (Object.getOwnPropertySymbols(table)[0] !== first) throw Error("first");
      if (Object.keys(table).join() !== "2,103,02,a,z") throw Error("keys");
      if (Object.values(table).join() !== "2,3,4,5,6") throw Error("values");
      const rows = Object.entries(table);
      if (rows.length !== 5 || rows[1][0] !== "103" || rows[1][1] !== 3) throw Error("entries");
    `);
    expect(getCrossed(native, ["ObjectBuiltin", "ReflectBuiltin"])).toEqual([]);
  });

  it("captures the keys once and reads each descriptor when its turn comes", async () => {
    await checkProperties(`
      const values = {
        get start() {
          delete this.a;
          this.added = 4;
          Object.defineProperty(this, "b", { enumerable: true });
          return 1;
        },
        a: 2
      };
      Object.defineProperty(values, "b", { configurable: true, value: 3 });
      if (Object.keys(values).join() !== "start,a") throw Error("keys read a getter");
      if (Object.values(values).join() !== "1,3") throw Error("values");
    `);
  });

  it("skips holes and inherited indices but includes length in an array's names", async () => {
    const native = await checkProperties(`
      const list = [];
      list[10001] = 1;
      list[3] = 2;
      list.label = 3;
      Array.prototype[8] = 4;
      if (Object.getOwnPropertyNames(list).join() !== "3,10001,length,label") throw Error("names");
      if (Object.keys(list).join() !== "3,10001,label") throw Error("keys");
      if (Object.values(list).join() !== "2,1,3") throw Error("values");
    `);
    expect(getCrossed(native, ["ObjectBuiltin"])).toEqual([]);
  });

  it("calls a setter on assignment and creates a data property on spread", async () => {
    await checkProperties(`
      let total = 0;
      const key = Symbol();
      const source = { 5: 4, [key]: 7 };
      const target = { set 5(n) { total += n; } };
      Object.assign(target, source);
      const copy = { set 5(n) { total += n; }, ...source };
      if (total !== 4 || target[5] !== undefined || copy[5] !== 4) throw Error("write");
      if (copy[key] !== 7 || target[key] !== 7) throw Error("symbol");
    `);
  });
});

describe("spreads objects and makes arguments objects natively", () => {
  const getSource = (expected: number) =>
    `const tag = Symbol("tag");
const defaults = { a: 1, [tag]: 5, b: 2 };
const dual = (body: (a: number, b: number) => number) =>
  function (this: unknown) {
    return arguments.length + body(arguments[0], arguments[1]);
  } as unknown as (a: number, b: number) => number;
const count = dual((a, b) => a + b);
export const step = (n: 0 | 1) => {
  const merged = { ...defaults, b: n, ...{ c: 3 } };
  const total = count(merged.a, merged.b) + merged.c + merged[tag];
  if (total !== ${expected} + n) throw new Error("wrong: " + total);
  return total;
};
`;

  it("agrees with JS.tla without crossing into it", async () => {
    const native = await checkModel(getSource(11), "differential");
    expect(getCallEntries(native)).toBeGreaterThan(0);
    expect(native.status).toBe("success");
    expect(
      getCrossed(native, ["CopyDataThen", "CopyDataProperties", "CreateUnmappedArgumentsObject"]),
    ).toEqual([]);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(11), "off")));
  });

  it("stops where JS.tla stops on another result", async () => {
    const native = await checkModel(getSource(10), "differential");
    expect(native.message).toContain("wrong: 11");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(10), "off")));
  });
});

describe("spreads, maps and slices arrays natively", () => {
  const getSource = (expected: number) =>
    `const items = [1, 2, 3, 4];
export const step = (n: 0 | 1) => {
  const copy = [0, ...items, ...items.slice(n, -1)];
  const doubled = copy.map((value, index) => value * 2 + index);
  const total = doubled.slice(-3).length + doubled[doubled.length - 1] + copy.length;
  if (total !== ${expected} - 2 * n) throw new Error("wrong: " + total);
  return total;
};
`;

  it("agrees with JS.tla without crossing into it", async () => {
    const native = await checkModel(getSource(24), "differential");
    expect(getCallEntries(native)).toBeGreaterThan(0);
    expect(native.status).toBe("success");
    expect(getCrossed(native, ["SpreadIntoArray", "ArrayBuiltin"])).toEqual([]);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(24), "off")));
  });

  it("stops where JS.tla stops on another result", async () => {
    const native = await checkModel(getSource(23), "differential");
    expect(native.message).toContain("wrong: 24");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(23), "off")));
  });
});

describe("constructs with default constructors natively", () => {
  const getSource = (expected: number) =>
    `class Plain {
  tag = "plain";
  count = 1;
}
class Child extends Plain {
  extra = this.count + 1;
}
export const step = (n: 0 | 1) => {
  const plain = new Plain();
  const child = new Child();
  const total = plain.count + child.extra + (child instanceof Plain ? 10 : 0) + n;
  if (total !== ${expected} + n) throw new Error("wrong: " + child.tag + total);
  return total;
};
`;

  it("agrees with JS.tla without crossing into it", async () => {
    const native = await checkModel(getSource(13), "differential");
    expect(getCallEntries(native)).toBeGreaterThan(0);
    expect(native.status).toBe("success");
    expect(
      getCrossed(native, ["ClassBuiltin", "ConstructObjectAt", "InitializeInstanceElements"]),
    ).toEqual([]);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(13), "off")));
  });

  it("stops where JS.tla stops on another result", async () => {
    const native = await checkModel(getSource(12), "differential");
    expect(native.message).toContain("wrong: plain13");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(12), "off")));
  });
});

describe("computes Math's functions without crossing into JS.tla", () => {
  const getSource = (expected: number) =>
    `const table: number[] = [];
for (let index = 0; index < 4; index++) table[index] = Math.floor(Math.abs(Math.sin(index + 1)) * 1000);
export const step = (n: 0 | 1) => {
  const total = table[n] + Math.round(Math.sqrt(16)) + Math.trunc(Math.log(Math.E));
  if (total !== ${expected}) throw new Error("wrong: " + total);
  return total;
};
`;

  it("agrees with JS.tla without crossing into it", async () => {
    const native = await checkModel(getSource(846), "differential");
    expect(getCallEntries(native)).toBeGreaterThan(0);
    expect(native.message).toContain("wrong: 914");
    expect(getCrossed(native, ["MathBuiltin"])).toEqual([]);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(846), "off")));
  });
});

describe("runs a function's while loop natively", () => {
  const getSource = (expected: number) =>
    `const hashString = (text: string) => {
  let hash = 5381;
  let index = text.length;
  while (index) hash = (hash * 33) ^ text.charCodeAt(--index);
  return hash >>> 0;
};
const seed = hashString("effect");
export const step = (n: 0 | 1) => {
  const hash = hashString("ab" + n) % 1000;
  if (hash !== ${expected} + n) throw new Error("wrong: " + hash + " " + seed);
  return hash;
};
`;

  it("agrees with JS.tla without crossing into it", async () => {
    const native = await checkModel(getSource(726), "differential");
    expect(getCallEntries(native)).toBeGreaterThan(0);
    expect(native.crossings.filter((entry) => entry[0].endsWith("@ProgramCode"))).toEqual([]);
    expect(getCrossed(native, ["LoopFrom", "Iterate"])).toEqual([]);
    expect(native.message).toContain("wrong: 751");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(726), "off")));
  });
});

describe("runs try statements natively", () => {
  const shapes = `const log: string[] = [];
const returns = (value: number) => {
  try {
    if (value > 0) return value * 2;
    throw new Error("negative " + value);
  } finally {
    log.push("returns " + value);
  }
};
const breaks = (values: number[]) => {
  let total = 0;
  for (const value of values) {
    try {
      if (value < 0) break;
      if (value === 2) continue;
      total += value;
    } finally {
      log.push("breaks " + value);
    }
  }
  return total;
};
const throwsInFinally = () => {
  try {
    return 1;
  } finally {
    throw new Error("from finally");
  }
};
const returnsInFinally = () => {
  try {
    throw new Error("lost");
  } finally {
    return 2;
  }
};
const catches = (run: () => unknown) => {
  try {
    return run();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
};
const destructures = (run: () => unknown) => {
  try {
    return run();
  } catch ({ message }) {
    return "destructured " + message;
  }
};
const catchesAll = (run: () => unknown) => {
  try {
    return run();
  } catch {
    return "caught";
  } finally {
    log.push("catchesAll");
  }
};
const rethrows = () => {
  try {
    throw new Error("first");
  } catch (error) {
    throw new Error("from catch " + (error instanceof Error ? error.message : ""));
  } finally {
    log.push("rethrows");
  }
};
const getOutcome = () => {
  log.length = 0;
  const results = [
    returns(3),
    catches(() => returns(-1)),
    breaks([1, 2, 3, -1, 5]),
    catches(throwsInFinally),
    returnsInFinally(),
    destructures(() => returns(-3)),
    catchesAll(() => returns(-2)),
    catches(rethrows),
    catches(() => {
      throw 7;
    }),
  ];
  return JSON.stringify({ results, log });
};
`;
  const node: unknown = runInNewContext(`${stripTypeScriptTypes(shapes)}\ngetOutcome();`);
  const getSource = (expected: string) =>
    `${shapes}
let count = 0;
export const step = (n: 0 | 1) => {
  const outcome = getOutcome();
  if (outcome !== ${JSON.stringify(expected)}) throw new Error("wrong: " + outcome);
  count = (count + n) % 2;
  return count;
};
`;

  it("agrees with Node and JS.tla without crossing into a try", async () => {
    expect(node).toBe(
      JSON.stringify({
        results: [
          6,
          "negative -1",
          4,
          "from finally",
          2,
          "destructured negative -3",
          "caught",
          "from catch first",
          "7",
        ],
        log: [
          "returns 3",
          "returns -1",
          "breaks 1",
          "breaks 2",
          "breaks 3",
          "breaks -1",
          "returns -3",
          "returns -2",
          "catchesAll",
          "rethrows",
        ],
      }),
    );
    const native = await checkModel(getSource(String(node)), "differential");
    expect(getCallEntries(native)).toBeGreaterThan(0);
    expect(getCrossed(native, ["Try"])).toEqual([]);
    expect(native.fallbacks.filter((entry) => entry[0].includes("Try"))).toEqual([]);
    expect(native.status).toBe("success");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(String(node)), "off")));
  });

  it("stops where JS.tla stops on another result", async () => {
    const native = await checkModel(getSource("{}"), "differential");
    expect(native.message).toContain(String.raw`wrong: {\"results\":[6,\"negative -1\",4,`);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource("{}"), "off")));
  });
});

describe("suspends inside a try", () => {
  const shapes = `const log: string[] = [];
function* numbers() {
  try {
    yield 1;
    yield 2;
  } finally {
    log.push("numbers");
  }
}
const getOutcome = () => {
  log.length = 0;
  const iterator = numbers();
  const first = iterator.next().value;
  iterator.return(0);
  return JSON.stringify({ first, all: [...numbers()], log });
};
`;
  const node: unknown = runInNewContext(`${stripTypeScriptTypes(shapes)}\ngetOutcome();`);
  const getSource = (expected: string) =>
    `${shapes}
let count = 0;
export const step = (n: 0 | 1) => {
  const outcome = getOutcome();
  if (outcome !== ${JSON.stringify(expected)}) throw new Error("wrong: " + outcome);
  count = (count + n) % 2;
  return count;
};
`;

  it("agrees with Node and JS.tla", async () => {
    expect(node).toBe(JSON.stringify({ first: 1, all: [1, 2], log: ["numbers", "numbers"] }));
    const native = await checkModel(getSource(String(node)), "differential");
    expect(getNativeFallbacks(native)).toEqual([]);
    expect(getCrossed(native, ["Generator"])).not.toEqual([]);
    expect(native.status).toBe("success");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(String(node)), "off")));
  });

  it("stops where JS.tla stops on another result", async () => {
    const native = await checkModel(getSource("{}"), "differential");
    expect(native.message).toContain(String.raw`wrong: {\"first\":1,`);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource("{}"), "off")));
  });
});

describe("reads whether a program exits natively in a try with a finally", () => {
  const shapes = `const log = [];
const settle = (value) => {
  try {
    if (value < 0) throw new Error("negative");
    return value * 2;
  } catch (error) {
    return error instanceof Error ? error.message : "";
  } finally {
    log.push(value);
  }
};
const getOutcome = () => {
  log.length = 0;
  return JSON.stringify({ results: [settle(1), settle(-1)], log });
};
`;
  const node: unknown = runInNewContext(`${shapes}\ngetOutcome();`);
  const getSource = (expected: string) =>
    `${shapes}
let count = 0;
export const step = (n: 0 | 1) => {
  const outcome = getOutcome();
  if (outcome !== ${JSON.stringify(expected)}) throw new Error("wrong: " + outcome);
  count = (count + n) % 2;
  return count;
};
`;
  const exits = `let count = 0;
let marks = "";
export const step = (n: 0 | 1) => {
  try {
    if (count === 2 && n === 1) process.exit();
    marks = marks.slice(-2) + "t";
    count = (count + 1) % 3;
  } finally {
    marks = marks.slice(-2) + "f";
  }
};
`;

  it("agrees with Node and JS.tla without crossing into IsExiting", async () => {
    expect(node).toBe(JSON.stringify({ results: [2, "negative"], log: [1, -1] }));
    const native = await checkModel(getSource(String(node)), "differential");
    expect(getCallEntries(native)).toBeGreaterThan(0);
    expect(getCrossed(native, ["IsExiting", "Try"])).toEqual([]);
    expect(native.status).toBe("success");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(String(node)), "off")));
  });

  it("stops where JS.tla stops on another result", async () => {
    const native = await checkModel(getSource("{}"), "differential");
    expect(native.message).toContain(String.raw`wrong: {\"results\":[2,\"negative\"],`);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource("{}"), "off")));
  });

  it("skips the finally where the program exits, as JS.tla does", async () => {
    const native = await checkModel(exits, "differential");
    expect(native.status).toBe("success");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(exits, "off")));
  });
});

describe("constructs an Error with a cause natively", () => {
  const shapes = `const inherited = Object.create({ cause: "from proto" });
const getOutcome = () => {
  const withCause = new Error("outer", { cause: "inner" });
  const undefinedCause = new Error("none", { cause: undefined });
  const noCause = new Error("plain", {});
  const nested = new Error("top", { cause: new Error("bottom", { cause: 7 }) });
  const described = Object.getOwnPropertyDescriptor(withCause, "cause");
  return JSON.stringify({
    keys: Object.getOwnPropertyNames(withCause),
    cause: withCause.cause,
    described: [described?.writable, described?.enumerable, described?.configurable],
    hasUndefined: Object.hasOwn(undefinedCause, "cause"),
    undefinedKeys: Object.getOwnPropertyNames(undefinedCause),
    hasNone: Object.hasOwn(noCause, "cause"),
    nested: [nested.cause instanceof Error ? nested.cause.message : "", nested.cause instanceof Error ? nested.cause.cause : 0],
    inherited: new Error("inherited", inherited).cause,
  });
};
`;
  const node: unknown = runInNewContext(`${shapes}\ngetOutcome();`);
  const getSource = (expected: string) =>
    `${shapes}
let count = 0;
export const step = (n: 0 | 1) => {
  const outcome = getOutcome();
  if (outcome !== ${JSON.stringify(expected)}) throw new Error("wrong: " + outcome);
  count = (count + n) % 2;
  return count;
};
`;
  const getDirect = (message: string) =>
    `let count = 0;
export const step = (n: 0 | 1) => {
  const error = new Error("m" + n, { cause: n });
  if (error.cause !== ${message === "" ? "n" : "2"}) throw new Error("wrong cause " + error.cause);
  count = (count + n) % 2;
  return count;
};
`;

  it("agrees with Node and JS.tla", async () => {
    expect(node).toBe(
      JSON.stringify({
        keys: ["stack", "message", "cause"],
        cause: "inner",
        described: [true, false, true],
        hasUndefined: true,
        undefinedKeys: ["stack", "message", "cause"],
        hasNone: false,
        nested: ["bottom", 7],
        inherited: "from proto",
      }),
    );
    const native = await checkModel(getSource(String(node)), "differential");
    expect(getCallEntries(native)).toBeGreaterThan(0);
    expect(native.status).toBe("success");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(String(node)), "off")));
  });

  it("stops where JS.tla stops on another result", async () => {
    const native = await checkModel(getSource("{}"), "differential");
    expect(native.message).toContain(
      String.raw`wrong: {\"keys\":[\"stack\",\"message\",\"cause\"],`,
    );
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource("{}"), "off")));
  });

  it("doesn't cross into ErrorBuiltin for an own cause", async () => {
    const native = await checkModel(getDirect(""), "differential");
    expect(getCrossed(native, ["ErrorBuiltin"])).toEqual([]);
    expect(native.status).toBe("success");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getDirect(""), "off")));
    const wrong = await checkModel(getDirect("2"), "differential");
    expect(wrong.message).toContain("wrong cause 0");
    expect(getCounts(wrong)).toEqual(getCounts(await checkModel(getDirect("2"), "off")));
  });
});

describe("runs Array.prototype.find natively", () => {
  const shapes = `const seen = [];
const items = [{ id: 1, name: "a" }, { id: 2, name: "b" }, { id: 3, name: "c" }];
const getOutcome = () => {
  seen.length = 0;
  const sparse = [1, , 3];
  const growing = [1, 2];
  const results = [
    items.find((item) => item.id === 2)?.name,
    items.find((item) => item.id === 9),
    sparse.find((value, index) => {
      seen.push(index + ":" + value);
      return value === 3;
    }),
    growing.find((value, index, array) => {
      array.push(value + 10);
      return value > 5;
    }),
    growing.length,
    items.find(function (item) {
      return item.id === this.wanted;
    }, { wanted: 3 })?.name,
    [0, "", null, "x"].find((value) => value),
  ];
  let thrown = "";
  try {
    items.find((item) => {
      if (item.id === 2) throw new Error("at " + item.name);
      return false;
    });
  } catch (error) {
    thrown = error instanceof Error ? error.message : "";
  }
  return JSON.stringify({ results, seen, thrown });
};
`;
  const node: unknown = runInNewContext(`${shapes}\ngetOutcome();`);
  const getSource = (expected: string) =>
    `${shapes}
let count = 0;
export const step = (n: 0 | 1) => {
  const outcome = getOutcome();
  if (outcome !== ${JSON.stringify(expected)}) throw new Error("wrong: " + outcome);
  count = (count + n) % 2;
  return count;
};
`;

  it("agrees with Node and JS.tla without crossing into ArrayBuiltin", async () => {
    expect(node).toBe(
      JSON.stringify({
        results: ["b", null, 3, null, 4, "c", "x"],
        seen: ["0:1", "1:undefined", "2:3"],
        thrown: "at b",
      }),
    );
    const native = await checkModel(getSource(String(node)), "differential");
    expect(getCallEntries(native)).toBeGreaterThan(0);
    expect(getCrossed(native, ["ArrayBuiltin"])).toEqual([]);
    expect(native.status).toBe("success");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(String(node)), "off")));
  });

  it("stops where JS.tla stops on another result", async () => {
    const native = await checkModel(getSource("{}"), "differential");
    expect(native.message).toContain(String.raw`wrong: {\"results\":[\"b\",null,3,`);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource("{}"), "off")));
  });
});

describe("reads numbers and sequences natively", () => {
  const getSource = (expected: string) =>
    `const scale = [0.1, 5e-324, 1.7976931348623157e308, 9007199254740993, 4294967296, -2147483649, 0.5];
const weigh = (first = 1, ...rest: number[]) => (first * (rest.length + 1)) / 8;
export const sum = (items: (0 | 1 | 2)[], n: 0 | 1) => {
  let total = n - 0.25;
  for (const item of items) {
    const factor = item === 0 ? weigh() : weigh(item, 4, 5);
    for (const value of scale) total = (total + value * (item - 1) * factor) / (items.length + 1);
  }
  if (items.length === 2 && items[0] === 2 && items[1] === 1 && n === 1 && total !== ${expected}) {
    throw new Error("wrong: " + total);
  }
  return total;
};
`;
  const PORTED = ["Num@ESRuntime", "Len", "Head", "Tail", "\\o"];

  it("agrees with Node and JS.tla without calling into JS.tla", async () => {
    const native = await checkModel(getSource("2.5370075909588028e+302"), "differential");
    expect(native.status).toBe("success");
    expect(native.pureCrossingSites.filter((entry) => PORTED.includes(entry[0]))).toEqual([]);
    expect(getCounts(native)).toEqual(
      getCounts(await checkModel(getSource("2.5370075909588028e+302"), "off")),
    );
  });

  it("stops where JS.tla stops on another result", async () => {
    const native = await checkModel(getSource("0"), "differential");
    expect(native.message).toContain("wrong: 2.5370075909588028e+302");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource("0"), "off")));
  });

  it("stops at the Tail of an empty sequence, as TLC does", async () => {
    const change: [string, string] = ["Tail(listValues)", "Tail(Tail(listValues))"];
    const source = getSource("2.5370075909588028e+302");
    const native = await checkModel(source, "differential", "spec.ts", change);
    expect(native.message).toContain("Attempted to apply Tail to the empty sequence.");
    expect(getCounts(native)).toEqual(
      getCounts(await checkModel(source, "off", "spec.ts", change)),
    );
  });
});

describe("checks set membership natively", () => {
  const getSource = (bound: number) => `export interface Fail {
  readonly _tag: "Fail";
  readonly label: "a" | "b";
}
export interface Die {
  readonly _tag: "Die";
}
export interface Bag {
  readonly reason: Fail | Die | undefined;
}
let total = 0;
export const take = (bag: Bag) => {
  const reason = bag.reason;
  total = (total + (reason === undefined ? 1 : reason._tag === "Die" ? 4 : reason.label === "a" ? 2 : 3)) % 7;
};
export const isSmall = () => total < ${bound};
`;
  const node = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `const model = await import("data:text/javascript," + encodeURIComponent(${JSON.stringify(stripTypeScriptTypes(getSource(6)))}));
for (const reason of [{ _tag: "Fail", label: "a" }, { _tag: "Fail", label: "b" }, undefined]) model.take({ reason });
console.log(model.isSmall());`,
    ],
    { encoding: "utf8" },
  ).stdout.trim();

  it("agrees with JS.tla over records, strings and model values", async () => {
    const native = await checkModel(getSource(7), "differential");
    expect(getEntries(native, "Convert")).toBeGreaterThan(0);
    expect(native.pureCrossingSites.filter((entry) => entry[0] === "\\in")).toEqual([]);
    expect(native.status).toBe("success");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(7), "off")));
  });

  it("counts a crossing into \\in where the converter compares its answer to TRUE", async () => {
    const native = await checkModel(getSource(7), "on", "spec.ts", [
      "IF x \\in Convert7In2 THEN",
      "IF (x \\in Convert7In2) = TRUE THEN",
    ]);
    expect(native.pureCrossingSites).toContainEqual(["\\in", 1]);
  });

  it("stops where Node and JS.tla find a larger total", async () => {
    expect(node).toBe("false");
    const native = await checkModel(getSource(6), "differential");
    expect(native.status).toBe("invariant-violation");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(6), "off")));
  });
});

describe("creates a RegExp from a literal natively", () => {
  const shapes = String.raw`const make = () => /a(?<digit>\d)/gu;
const getOutcome = () => {
  const plain = /Generator\.next|~effect\/(?:Effect|Utils)/;
  const first = make();
  const second = make();
  const lastIndex = Object.getOwnPropertyDescriptor(plain, "lastIndex");
  const results = [
    plain.test("at Generator.next (x)"),
    plain.test("at ~effect/Utils"),
    plain.test("other"),
    plain.lastIndex,
    plain.source,
    plain.flags,
    Object.getOwnPropertyNames(plain).join(","),
    [lastIndex.value, lastIndex.writable, lastIndex.enumerable, lastIndex.configurable].join(","),
    Object.getPrototypeOf(plain) === RegExp.prototype,
    first === second,
    first.exec("a1a2")?.groups?.digit,
    first.lastIndex,
    second.lastIndex,
    first.exec("a1a2")?.[0],
    first.lastIndex,
    /[\q{ab}c]/v.test("ab"),
    /x/dgimsy.flags,
    /ß/i.test("SS"),
    /\u{1F600}/u.source,
  ];
  return JSON.stringify(results);
};
`;
  const node: unknown = runInNewContext(`${shapes}\ngetOutcome();`);
  const getSource = (expected: string) =>
    `${shapes}
let count = 0;
export const step = (n: 0 | 1) => {
  const outcome = getOutcome();
  if (outcome !== ${JSON.stringify(expected)}) throw new Error("wrong: " + outcome);
  count = (count + n) % 2;
  return count;
};
`;

  it("agrees with Node and JS.tla without crossing into RegExpCreate", async () => {
    expect(node).toBe(
      JSON.stringify([
        true,
        true,
        false,
        0,
        String.raw`Generator\.next|~effect\/(?:Effect|Utils)`,
        "",
        "lastIndex",
        "0,true,false,false",
        true,
        false,
        "1",
        2,
        0,
        "a2",
        4,
        true,
        "dgimsy",
        false,
        String.raw`\u{1F600}`,
      ]),
    );
    const native = await checkModel(getSource(String(node)), "differential");
    expect(getCallEntries(native)).toBeGreaterThan(0);
    expect(getCrossed(native, ["RegExpCreate"])).toEqual([]);
    expect(native.status).toBe("success");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(String(node)), "off")));
  });

  it("stops where JS.tla stops on another result", async () => {
    const native = await checkModel(getSource("[]"), "differential");
    expect(native.message).toContain("wrong: [true,true,false,0,");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource("[]"), "off")));
  });
});

describe("replaces through a RegExp flag getter the script redefined", () => {
  const getSource = (owner: string, flag: string, expected: string) => `
    var rx = /a/g;
    Object.defineProperty(${owner}, "${flag}", {
      get() {
        RegExp.prototype.exec = () => null;
      },
    });
    var replaced = rx[Symbol.replace]("abba", "c");
    if (replaced !== "${expected}") throw new Error("replaced " + replaced);
  `;

  it.each([
    ["RegExp.prototype", "unicode"],
    ["rx", "multiline"],
  ])("runs the getter of %s.%s as JS.tla does", async (owner, flag) => {
    const source = getSource(owner, flag, "abba");
    expect(() => runInNewContext(source)).not.toThrow();
    const native = await checkTest262Script(source, "differential");
    expect(native.status).toBe("success");
    expect(getCounts(native)).toEqual(getCounts(await checkTest262Script(source, "off")));
  });

  it("stops where JS.tla stops on another result", async () => {
    const source = getSource("RegExp.prototype", "unicode", "cbbc");
    expect(() => runInNewContext(source)).toThrow("replaced abba");
    const native = await checkTest262Script(source, "differential");
    expect(native.status).toBe("error");
    expect(native.message).toBe((await checkTest262Script(source, "off")).message);
  });

  it("replaces with a RegExp whose flag getters are the builtins without crossing into JS.tla", async () => {
    const source = `
      var replaced = /a/g[Symbol.replace]("abba", "c") + "abba".replace(/b/gu, "d");
      if (replaced !== "cbbcadda") throw new Error("replaced " + replaced);
    `;
    expect(() => runInNewContext(source)).not.toThrow();
    const native = await checkTest262Script(source, "differential");
    expect(native.status).toBe("success");
    expect(getCrossed(native, ["RegExpBuiltin"])).toEqual([]);
  });
});

describe("splits and matches with a RegExp as JS.tla does", () => {
  const getSource = (body: string, expected: string) => `
    const log = [];
    const results = [];
    ${body}
    const outcome = JSON.stringify([results, log]);
    if (outcome !== ${JSON.stringify(expected)}) throw new Error("outcome " + outcome);
  `;
  const getOutcome = (body: string): string =>
    runInNewContext(
      `"use strict"; const log = []; const results = []; ${body} JSON.stringify([results, log]);`,
    );

  it.each([
    [
      "splits",
      String.raw`
      for (const [text, pattern] of [
        ["push  1 2", /\s+/],
        ["a, b,c", /\s*(,)(x)?\s*/],
        ["abc", /(?:)/],
        ["abc", /x*/],
        ["abc", /c/g],
        ["\u{1F600}a", /(?:)/],
        ["aXbxc", /x/gi],
        ["a\nb", /^/m],
        ["abab", /(?<=(a))/],
      ]) {
        pattern.lastIndex = 2;
        results.push(text.split(pattern), pattern[Symbol.split](text), pattern.lastIndex);
      }
    `,
    ],
    [
      "matches",
      String.raw`
      for (const [text, pattern] of [
        ["a1b22", /[a-z]\d+/g],
        ["a1b22", /([a-z])(\d+)(x)?/g],
        ["a1b22", /([a-z])(\d+)(x)?/],
        ["abc", /(?:)/g],
        ["aab", /c/g],
      ]) {
        pattern.lastIndex = 1;
        const match = text.match(pattern);
        results.push(match, match?.index, pattern[Symbol.match](text), pattern.lastIndex);
      }
    `,
    ],
  ])("%s without crossing into JS.tla", async (_name, body) => {
    const native = await checkTest262Script(getSource(body, getOutcome(body)), "differential");
    expect(native.message).toBeUndefined();
    expect(native.status).toBe("success");
    expect(getCrossed(native, ["RegExpBuiltin", "StringBuiltin"])).toEqual([]);
  });

  it.each([
    ["an exec of its own", "pattern.exec = () => (log.push('exec'), null);"],
    ["methods of its own", "pattern[Symbol.split] = pattern[Symbol.match] = () => 'own';"],
    [
      "a getter for its flags",
      "Object.defineProperty(pattern, 'flags', { get: () => (log.push('flags'), 'g') });",
    ],
    [
      "another constructor",
      "pattern.constructor = { [Symbol.species]: function (source, flags) { log.push(flags); return new RegExp(/b/, flags); } };",
    ],
    ["no constructor", "pattern.constructor = undefined;"],
    [
      "a getter for Symbol.match",
      "Object.defineProperty(pattern, Symbol.match, { get: () => { log.push('match'); } });",
    ],
    [
      "a subclass",
      "pattern = new (class extends RegExp { exec(text) { log.push(text); return super.exec(text); } })(pattern);",
    ],
    ["a frozen lastIndex", "Object.freeze(pattern);"],
    [
      "a redefined species",
      "Object.defineProperty(RegExp, Symbol.species, { get() { log.push('species'); return this; } });",
    ],
    [
      "a redefined exec",
      "const exec = RegExp.prototype.exec; RegExp.prototype.exec = function (text) { log.push('exec'); return exec.call(this, text); };",
    ],
    ["match indices", "pattern = /(,)/dg;"],
    ["set notation", "pattern = /[,--b]/gv;"],
    ["the sticky flag", "pattern = /[a,]/gy;"],
    ["the unicode flag", "pattern = /(?:)/gu;"],
    ["a named group", "pattern = /(?<comma>,)/;"],
  ])("runs a RegExp with %s as Node does", async (_name, setup) => {
    const body = `
      let pattern = /(,)/g;
      ${setup}
      for (const run of [
        () => "a,b,\\u{1F600}".split(pattern),
        () => "a,b,c".split(pattern, 3),
        () => "".split(pattern),
        () => "".match(pattern),
        () => "a,b,\\u{1F600}".match(pattern),
      ]) {
        try {
          results.push(run());
        } catch (error) {
          results.push(error.name);
        }
      }
    `;
    const native = await checkTest262Script(getSource(body, getOutcome(body)), "differential");
    expect(native.message).toBeUndefined();
    expect(native.status).toBe("success");
  });
});

describe("concatenates an array a getter changes during the copy as JS.tla does", () => {
  const getSource = (change: string, expected: string) => `
    var later = [1, 2];
    var first = [];
    Object.defineProperty(first, "0", {
      get() {
        ${change};
        return "x";
      },
    });
    var joined = JSON.stringify(first.concat(later));
    if (joined !== '${expected}') throw new Error("joined " + joined);
  `;

  it.each([
    ["later.length = 0", '["x"]'],
    ["Object.defineProperty(later, Symbol.isConcatSpreadable, { value: false })", '["x",[1,2]]'],
    [
      "Object.defineProperty(later, Symbol.isConcatSpreadable, { get: () => false })",
      '["x",[1,2]]',
    ],
  ])("reads the later array's spreadability and length after %s", async (change, expected) => {
    const source = getSource(change, expected);
    expect(() => runInNewContext(source)).not.toThrow();
    const native = await checkTest262Script(source, "differential");
    expect(native.status).toBe("success");
    expect(getCounts(native)).toEqual(getCounts(await checkTest262Script(source, "off")));
  });

  it("stops where JS.tla stops on another result", async () => {
    const source = getSource("later.length = 0", '["x",null,null]');
    expect(() => runInNewContext(source)).toThrow('joined ["x"]');
    const native = await checkTest262Script(source, "differential");
    expect(native.status).toBe("error");
    expect(native.message).toBe((await checkTest262Script(source, "off")).message);
  });

  it("concatenates plain arrays without crossing into ArrayBuiltin", async () => {
    const source = `
      var joined = [1, [2]].concat([3], 4, [[5]]);
      if (joined.length !== 5 || joined[4][0] !== 5) throw new Error("joined " + joined.length);
    `;
    expect(() => runInNewContext(source)).not.toThrow();
    const native = await checkTest262Script(source, "differential");
    expect(native.status).toBe("success");
    expect(getCrossed(native, ["ArrayBuiltin"])).toEqual([]);
  });
});

describe("doesn't hash RegExp's legacy statics for each match", () => {
  const COUNT_MULTIPLICATIONS = `const multiply = Math.imul;
let count = 0;
Math.imul = (left, right) => {
  count++;
  return multiply(left, right);
};
process.on("exit", () => console.error("multiplied " + count));`;
  const countMultiplications = (pattern: string) => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-step-engine-"));
    onTestFinished(() => rmSync(directory, { recursive: true, force: true }));
    writeFileSync(
      join(directory, "spec.ts"),
      `const input = "ab, cd ".repeat(140);
let size = 0;
export const replace = (extra: 0 | 1) => {
  size = input.replace(${pattern}, "w").length + extra;
};
`,
    );
    const result = spawnSync(
      process.execPath,
      [
        "--import",
        `data:text/javascript,${encodeURIComponent(COUNT_MULTIPLICATIONS)}`,
        DIST_CLI,
        "-workers",
        "1",
        "-noGenerateSpecTE",
        "spec.ts",
      ],
      { cwd: directory, encoding: "utf8" },
    );
    expect(result.stdout).toContain("7 states generated, 3 distinct states found");
    return [...result.stderr.matchAll(/^multiplied (\d+)$/gm)].reduce(
      (count, match) => count + Number(match[1]),
      0,
    );
  };

  it("hashes about as much for 280 matches as for one", () => {
    const multiplications = countMultiplications("/^[a-z]+/g");
    expect(multiplications).toBeGreaterThan(0);
    expect(countMultiplications("/[a-z]+/g")).toBeLessThan(2 * multiplications);
  });
});

describe("gives a sticky RegExp replace past the substitution limit back to JS.tla", () => {
  const source = `
    var replaced = ("a" + "b".repeat(2100000)).replace(/a/y, "$'$'");
    if (replaced.length !== 6300000) throw new Error("replaced " + replaced.length);
  `;

  it("stops where JS.tla stops instead of matching again past the moved lastIndex", async () => {
    expect(() => runInNewContext(source)).not.toThrow();
    const native = await checkTest262Script(source, "differential");
    expect(native.status).toBe("error");
    expect(native.message).toContain("tla-ts can't model a replacement longer than tla-ts holds");
  });
});

describe("calls a built-in with a value from Math.random as JS.tla does", () => {
  const source = `const draws = [0];
export const step = (n: 0 | 1) => {
  const draw = Math.random();
  return draws.indexOf(draw) + n;
};
`;

  it("stops where JS.tla stops on reading the draw", async () => {
    const native = await checkModel(source, "differential");
    expect(native.message).toContain("tla-ts can't read a value made from Math.random");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(source, "off")));
  });

  it.each([
    [
      "bind reads a value from Math.random as a function's length",
      'Object.defineProperty(() => n, "length", { value: draw }).bind(null).length',
    ],
    [
      "bind reads a text from Math.random as a function's name",
      'Object.defineProperty(() => n, "name", { value: draw.toString(36) }).bind(null).name',
    ],
    [
      "a set trap takes a value from Math.random for a frozen one",
      "((new Proxy<{ id: number }>(Object.freeze({ id: n }), { set: () => true })).id = draw)",
    ],
    [
      "a get trap returns a value from Math.random for a frozen one",
      "Object.create(new Proxy(Object.freeze({ id: n }), { get: () => draw })).id",
    ],
  ])("stops where %s", async (_title, read) => {
    const reader = `const draw = Math.random();
const names = ["a"];
export const step = (n: 0 | 1) => {
  names[0] = "b";
  return [${read}].length;
};
`;
    const native = await checkModel(reader, "on");
    expect(native.message).toContain("a value made from Math.random");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(reader, "off")));
  });
});

describe("keeps objects with keys made from Math.random in the step engine", () => {
  const getSource = (body: string, key = `"__reactFiber$" + Math.random().toString(36).slice(2)`) =>
    `const fiberKey = ${key};
const nodes: Record<string, unknown>[] = [{ text: "a" }, { text: "b" }];
for (const node of nodes) node[fiberKey] = { count: 0 };
export const click = (n: 0 | 1) => {
  const node = nodes[n];
  const fiber = node[fiberKey] as { count: number };
  fiber.count = (fiber.count + 1) % 3;
  ${body}
  return fiber.count;
};
`;
  const readMissing = "node.label = String(fiber.count) + String(node.missing);";
  const readMaybeEqual = 'node.label = String(fiber.count) + String(node["__reactFiber$x"]);';

  it("agrees with JS.tla without falling back to it", async () => {
    const native = await checkModel(getSource(readMissing), "differential");
    expect(getCallEntries(native)).toBeGreaterThan(0);
    expect(native.fallbacks.filter((entry) => entry[0].includes("Math.random"))).toEqual([]);
    expect(native.status).toBe("success");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(readMissing), "off")));
  });

  it("tells a key apart by the units that end a key made from Math.random", async () => {
    const source = getSource(readMissing, `Math.random().toString(36).slice(2) + "$fiber"`);
    const native = await checkModel(source, "differential");
    expect(native.fallbacks.filter((entry) => entry[0].includes("Math.random"))).toEqual([]);
    expect(native.status).toBe("success");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(source, "off")));
  });

  it.each([
    ["before", readMaybeEqual],
    ["after", `node.text = "c";\n  ${readMaybeEqual}`],
  ])(
    "stops where a key may equal one made from Math.random %s a write, as JS.tla does",
    async (_name, body) => {
      const native = await checkModel(getSource(body), "on");
      expect(native.message).toContain(
        "tla-ts can't tell whether a value made from Math.random equals another",
      );
      expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(body), "off")));
    },
  );
});

describe("runs eval code natively, as JS.tla runs it", () => {
  const getSource = (last: string, extra: number) => `let kept: number[] = [];
const run = (n: number): string =>
  eval("for (let turn = 0; turn < 4; turn++) { kept.push(turn); if (turn === n) ${last}; } 'done';");
export const step = (n: 0 | 1 | 2) => {
  kept = [];
  let outcome = "";
  try {
    outcome = run(n);
  } catch (error) {
    outcome = (error as Error).message;
  }
  const seen = outcome + " " + kept.length;
  if (seen !== "at " + n + " " + (n + ${extra})) throw new Error("wrong: " + seen);
};
`;
  const THROW = "throw new RangeError('at ' + turn)";
  const runNode = (source: string) =>
    spawnSync(
      process.execPath,
      [
        "--input-type=module-typescript",
        "-e",
        `${source}for (const n of [0, 1, 2] as const) step(n);`,
      ],
      { encoding: "utf8" },
    );
  const checkBoth = async (source: string) => {
    const native = await checkModel(source, "differential");
    const counts = getCounts(await checkModel(source, "off"));
    expect(getCounts(native)).toEqual(counts);
    const alone = await checkModel(source, "on");
    expect(getCounts(alone)).toEqual(counts);
    expect(new Map(alone.entries).get("EvalRun")).toBeGreaterThan(0);
    return native;
  };

  it("keeps what the code wrote before it threw", async () => {
    expect(runNode(getSource(THROW, 1)).status).toBe(0);
    expect(await checkBoth(getSource(THROW, 1))).toMatchObject({ status: "success" });
  });

  it("rejects another count of writes before the throw", async () => {
    expect(runNode(getSource(THROW, 2)).stderr).toContain("Error: wrong: at 0 1");
    expect((await checkBoth(getSource(THROW, 2))).message).toContain("wrong: at 0 1");
  });

  it("stops partway at code that tla-ts can't run", async () => {
    const source = getSource("setTimeout(function () {}, 2147483648)", 1);
    expect((await checkBoth(source)).message).toContain("tla-ts can't run a timer of a delay");
  });
});

describe("replays a failure in JS.tla", () => {
  const source = `"use strict";
function make() {
  return setTimeout(function () {}, 2147483648);
}
var count = 0;
/** @param {0 | 1} n */
exports.step = function (n) {
  count += n;
  return count > 1 ? make() : count;
};
`;
  const runCli = (directory: string, mode: string) =>
    spawnSync(process.execPath, [DIST_CLI, "-workers", "1", "-noGenerateSpecTE", "spec.js"], {
      cwd: directory,
      encoding: "utf8",
      env: { ...process.env, TLA_TS_STEP_ENGINE: mode },
    })
      .stdout.split("\n")
      .filter((line) => !/^(Running|Starting|Finished)/.test(line));

  it("prints the call stack JS.tla's replay finds", () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-step-engine-"));
    writeFileSync(join(directory, "spec.js"), source);
    const off = runCli(directory, "off");
    const native = runCli(directory, "differential");
    rmSync(directory, { recursive: true, force: true });
    expect(off.join("\n")).toContain("tla-ts can't run a timer of a delay");
    expect(off.join("\n")).toContain("nested");
    expect(native).toEqual(off);
  });
});

describe("finds a symbol-keyed property that the same run wrote", () => {
  const source = `let count = 0;
const iterate = (iterable: Iterable<number>) => {
  let total = 0;
  for (const item of iterable) total += item;
  return total;
};
export const step = (n: 0 | 1) => {
  const iterable = {
    *[Symbol.iterator]() {
      yield n;
      yield 1;
    },
  };
  count = (count + iterate(iterable)) % 3;
  return count;
};
`;

  it("agrees with JS.tla", async () => {
    const native = await checkModel(source, "differential");
    expect(getCallEntries(native)).toBeGreaterThan(0);
    expect(native.crossings.some((entry) => entry[0] === "GetIteratorNamed@ESRuntime")).toBe(false);
    expect(native.status).toBe("success");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(source, "off")));
  });
});

describe("reads a value's @@iterator once where it isn't callable", () => {
  const node: unknown = JSON.parse(
    runInNewContext(`let reads = 0;
let message = "";
const iterate = (iterable) => {
  let last = "";
  for (const item of iterable) last = String(item);
  return last;
};
const iterable = {
  get [Symbol.iterator]() {
    reads += 1;
    return 0;
  },
};
try {
  message = iterate(iterable);
} catch (error) {
  message = error.message;
}
JSON.stringify({ reads, message });`),
  );
  const source = `let count = 0;
let reads = 0;
const iterate = (iterable: number[]) => {
  let last = "";
  for (const item of iterable) last = String(item);
  return last;
};
const iterable = {
  get [Symbol.iterator]() {
    reads += 1;
    return 0;
  },
} as unknown as number[];
export const step = (n: 0 | 1) => {
  reads = 0;
  let message = "";
  try {
    message = iterate(iterable);
  } catch (error) {
    message = error instanceof Error ? error.message : "";
  }
  if (JSON.stringify({ reads, message }) !== ${JSON.stringify(JSON.stringify(node))}) {
    throw new Error(reads + " reads: " + message);
  }
  count = (count + n) % 2;
  return count;
};
`;

  it("agrees with Node", async () => {
    expect(node).toEqual({ reads: 1, message: "iterable is not iterable" });
    const native = await checkModel(source, "differential");
    expect(getCallEntries(native)).toBeGreaterThan(0);
    expect(native.crossings.some((entry) => entry[0] === "GetIteratorNamed@ESRuntime")).toBe(false);
    expect(native.status).toBe("success");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(source, "off")));
  });
});

describe("constructs with a prototype that isn't an object", () => {
  const isObjectPrototype: unknown = runInNewContext(`function make(value) {
  this.value = value;
}
make.prototype = 5;
Object.getPrototypeOf(new make(1)) === Object.prototype;`);
  const source = `function make(this: { value: number }, value: number) {
  this.value = value;
}
make.prototype = 5;
const Make = make as unknown as new (value: number) => { value: number };
let count = 0;
export const step = (n: 0 | 1) => {
  const made = new Make(n);
  if ((Object.getPrototypeOf(made) === Object.prototype) !== ${String(isObjectPrototype)}) {
    throw new Error("another prototype");
  }
  count = (count + made.value + 1) % 3;
  return count;
};
`;

  it("agrees with Node", async () => {
    expect(isObjectPrototype).toBe(true);
    const native = await checkModel(source, "differential");
    expect(native.crossings.some((entry) => entry[0] === "OrdinaryConstruct@ESRuntime")).toBe(
      false,
    );
    expect(native.status).toBe("success");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(source, "off")));
  });
});

describe("runs a library's checked calls natively", () => {
  const getSource = (most: number) =>
    `export const sum = (a: 0 | 1 | 2, b: 0 | 1 | 2) => {
  const items = [a, b];
  let total = 0;
  for (const item of items) total += item;
  if (total > ${most}) throw new Error("too much: " + total);
  return total;
};
`;
  const SETTLING = ["RunJobs", "RunTasks", "UnhandledRejection", "BlockBindNames"];

  it("agrees with JS.tla without crossing into it to settle", async () => {
    const native = await checkModel(getSource(4), "differential");
    expect(getAssumedEntries(native)).toBeGreaterThan(0);
    expect(getCrossed(native, SETTLING)).toEqual([]);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(4), "off")));
  });

  it("stops where a call throws, as JS.tla does", async () => {
    const native = await checkModel(getSource(3), "differential");
    expect(getAssumedEntries(native)).toBeGreaterThan(0);
    expect(native.message).toContain("too much: 4");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(3), "off")));
  });
});

describe("finds a rejection that nothing handles after a library's checked call", () => {
  const getSource = (isHandled: boolean) =>
    `export const settle = (a: 0 | 1, b: 0 | 1) => {
  const rejected = Promise.reject(new Error("unhandled: " + (a + b)));
  ${isHandled ? 'rejected.catch(() => "handled");' : ""}
  return a + b;
};
`;

  it("stops with the rejection's reason, as JS.tla does", async () => {
    const native = await checkModel(getSource(false), "differential");
    expect(getAssumedEntries(native)).toBeGreaterThan(0);
    expect(native.message).toContain("unhandled: 0");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(false), "off")));
  });

  it("passes where a handler catches it, as JS.tla does", async () => {
    const native = await checkModel(getSource(true), "differential");
    expect(native.status).toBe("success");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(true), "off")));
  });
});

describe("finds a rejection that JS.tla makes in a crossing after a clean settle", () => {
  const source = `let made = 0;
const late = new Proxy(
  new Proxy({ value: 0 }, {}),
  {
    get: (target, key) => {
      Promise.reject(new Error("late: " + made));
      return Reflect.get(target, key);
    },
  },
);
export interface Box {
  readonly value: number;
}
export const box = (value: 0 | 1): Box => {
  made = Math.min(made + 1, 3);
  return made > 2 ? { value: value + late.value } : { value };
};
export const total = (boxes: (key: 0 | 1 | 2) => Box) =>
  boxes(0).value + boxes(1).value + boxes(2).value;
`;

  const node = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `const model = await import("data:text/javascript," + encodeURIComponent(${JSON.stringify(stripTypeScriptTypes(source))}));
const boxes = [model.box(0), model.box(0), model.box(1)];
model.total((key) => boxes[key]);`,
    ],
    { encoding: "utf8" },
  );

  it("stops with the rejection's reason, as Node and JS.tla do", async () => {
    expect(node.stderr).toContain("Error: late: 3");
    const native = await checkModel(source, "differential");
    expect(getCrossed(native, ["GetV"])).not.toEqual([]);
    expect(native.message).toContain("late: 3");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(source, "off")));
  });

  it("stops there where pages with clear rejection bits go unscanned", async () => {
    const native = await checkModel(source, "on");
    expect(native.message).toContain("late: 3");
  });
});

describe("finds a rejection that the module left as it loaded", () => {
  const source = `const held = Promise.reject(new Error("held as it loaded"));
export const add = (a: 0 | 1, b: 0 | 1) => (held === undefined ? 0 : a + b);
`;
  const loadUnchecked: [string, string] = [
    "LET u == UnhandledRejection(j.s) IN IF IsAbrupt(u) THEN u ELSE RunTasks(u.s))",
    "RunTasks(j.s))",
  ];

  it("reports it from a page that a checked call leaves unchanged, as JS.tla does", async () => {
    const off = await checkModel(source, "off", "spec.ts", loadUnchecked);
    expect(off.message).toContain("held as it loaded");
    const native = await checkModel(source, "on", "spec.ts", loadUnchecked);
    expect(getAssumedEntries(native)).toBeGreaterThan(0);
    expect(getCounts(native)).toEqual(getCounts(off));
  });
});

describe("runs Array's constructor, isArray, from, reduce and reduceRight natively", () => {
  const getSource = (most: number) =>
    `const count = (n: number) => {
  let at = 0;
  return {
    [Symbol.iterator]() { return this; },
    next: () => (at < n ? { value: at++, done: false } : { value: undefined, done: true }),
  };
};
export const step = (n: 0 | 1 | 2) => {
  let closed = 0;
  const closing = {
    [Symbol.iterator]: () => ({
      next: () => ({ value: 1, done: false }),
      return: () => { closed++; return {}; },
    }),
  };
  const sized = new Array<number>(n + 1);
  for (let index = 0; index <= n; index++) sized[index] = index * 2;
  const listed = Array(n, n + 1);
  const one = Array("x");
  const copied = Array.from(sized);
  const counted = Array.from(count(n + 2), (value, index) => value + index);
  const isArrays =
    Number(Array.isArray(sized)) + Number(Array.isArray({ length: 1 })) + Number(Array.isArray("a"));
  try {
    Array.from(closing, () => { throw new Error("stop"); });
  } catch {
    closed += 10;
  }
  const sum = counted.reduce((total, value) => total + value, 0);
  const joined = sized.reduceRight((text, value) => text + "," + value, "");
  const first = copied.reduce((left, right) => left + right);
  const total = sum + first + listed.length + one.length + counted.length + isArrays + joined.length + closed;
  if (total > ${most}) throw new Error("too much: " + total);
  return total;
};
`;

  it("agrees with JS.tla without crossing into its Array builtins", async () => {
    const native = await checkModel(getSource(43), "differential");
    expect(native.status).toBe("success");
    expect(getCrossed(native, ["ArrayBuiltin"])).toEqual([]);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(43), "off")));
  });

  it("stops where JS.tla stops on another result", async () => {
    const native = await checkModel(getSource(30), "differential");
    expect(native.message).toContain("too much: 43");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(30), "off")));
  });
});

describe("fills an array in the step engine", () => {
  it("fills holes with the same value between relative indices", async () => {
    const source = `export const step = (value: 0 | 1) => {
  const item = { value };
  const items = new Array(5);
  const result = items.fill(item, -4.9, -1);
  item.value = 1;
  if (result !== items || 0 in items || 4 in items ||
      !Object.hasOwn(items, 2) || items[1] !== item || items[2] !== item || items[3].value !== 1) throw new Error("fill");
};`;
    const native = await checkModel(source, "differential");
    expect(native.status).toBe("success");
    expect(getCallEntries(native)).toBeGreaterThan(0);
    expect(getCrossed(native, ["ArrayBuiltin", "FillFrom", "RelationalRightThen"])).toEqual([]);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(source, "off")));
  });

  it("defines each filled element independently", async () => {
    const source = `export const step = () => {
  const items = new Array(5);
  items.fill(3);
  Object.defineProperty(items, "1", { enumerable: false });
  Object.defineProperty(items, "2", { configurable: false });
  items.fill(9);
  items[0] = 7;
  delete items[3];
  if (items[0] !== 7 || items[1] !== 9 || items[2] !== 9 || items[4] !== 9 ||
      Object.keys(items).join() !== "0,2,4" || 3 in items || !Object.hasOwn(items, 4) ||
      Object.getOwnPropertyDescriptor(items, 2).configurable) throw new Error("descriptors");
};`;
    const native = await checkModel(source, "differential");
    expect(native.message).toBeUndefined();
    expect(getCounts(native)).toEqual(getCounts(await checkModel(source, "off")));
  });

  it("calls an inherited setter before checking a later hole", async () => {
    const source = `export const step = () => {
  const items = new Array(3);
  let seen = 0;
  Object.setPrototypeOf(items, { set 1(value) {
    seen = value;
    Object.preventExtensions(this);
  } });
  let failed = false;
  try { Array.prototype.fill.call(items, 4); }
  catch (error) { failed = error instanceof TypeError; }
  if (!failed || seen !== 4 || items[0] !== 4 || !(1 in items) ||
      Object.hasOwn(items, 1) || 2 in items) throw new Error("inherited setter");
};`;
    const native = await checkModel(source, "differential");
    expect(native.message).toBeUndefined();
    expect(getCounts(native)).toEqual(getCounts(await checkModel(source, "off")));
  });

  it("uses the original length when a setter shortens the array", async () => {
    const source = `export const step = () => {
  const items = [0, 1, 2, 3];
  let seen = 0;
  Object.defineProperty(items, "1", { set(value) {
    seen += items[0] + value;
    items.length = 2;
  } });
  items.fill(5);
  if (seen !== 10 || items.length !== 4 || items[2] !== 5 || items[3] !== 5) throw new Error("order");
};`;
    const native = await checkModel(source, "differential");
    expect(native.status).toBe("success");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(source, "off")));
  });

  it("keeps earlier writes when a later index is read-only", async () => {
    const source = `export const step = () => {
  const items = [0, 1, 2];
  Object.defineProperty(items, "1", { writable: false });
  try {
    items.fill(4);
  } catch (error) {
    if (error instanceof TypeError) throw new Error("after fill: " + items);
  }
};`;
    const native = await checkModel(source, "differential");
    expect(native.message).toContain("after fill: 4,1,2");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(source, "off")));
  });
});

describe("sorts a short array natively", () => {
  const getSource = (most: number) =>
    `export const step = (n: 0 | 1 | 2) => {
  let calls = 0;
  const short = [3, n, 1, undefined, 2].sort((left, right) => {
    calls++;
    return (left ?? 0) - (right ?? 0);
  });
  const long = [9, 8, 7, 6, 5, n, 4, 10, 3, 2, 1].sort((left, right) => {
    calls++;
    return String(left - right) as unknown as number;
  });
  const plain = [10, 9, n, 100].sort();
  const holes = [5, , n, undefined].sort();
  const joined = [short, long, plain].reduce(
    (text, array) => array.reduce((inner, value) => inner + "," + value, text + "|"),
    "",
  );
  const text = joined + holes.length + String(2 in holes) + String(3 in holes);
  const total = text.length + calls + n;
  if (total > ${most}) throw new Error("too much: " + total);
  return total;
};
`;

  it("agrees with Node and JS.tla without crossing into its Array builtins", async () => {
    const native = await checkModel(getSource(96), "differential");
    expect(native.status).toBe("success");
    expect(getCrossed(native, ["ArrayBuiltin"])).toEqual([]);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(96), "off")));
  });

  it("stops where JS.tla stops on another result", async () => {
    const native = await checkModel(getSource(95), "differential");
    expect(native.message).toContain("too much: 96");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(95), "off")));
  });
});

describe("runs compound assignments natively", () => {
  const getSource = (most: number, options: { isObjectAdded: boolean }) =>
    `export const step = (n: 0 | 1 | 2) => {
  let total = n;
  total += 2;
  total *= 3;
  total -= 1;
  total %= 7;
  let text = "a";
  text += n;
  text += true;
  const box = { count: n, items: [n, 1] };
  box.count += 5;
  box.items[1] <<= 2;
  let mixed = "x";
  ${options.isObjectAdded ? 'mixed += { toString: () => "y" } as unknown as string;' : 'mixed += "y";'}
  const sum = total + text.length + box.count + box.items[1] + mixed.length;
  if (sum > ${most}) throw new Error("too much: " + sum);
  return sum;
};
`;

  it("agrees with JS.tla without crossing into it", async () => {
    const native = await checkModel(getSource(23, { isObjectAdded: false }), "differential");
    expect(native.status).toBe("success");
    expect(getCrossed(native, ["CompoundThen"])).toEqual([]);
    expect(getCounts(native)).toEqual(
      getCounts(await checkModel(getSource(23, { isObjectAdded: false }), "off")),
    );
  });

  it("stops where JS.tla stops on another result, through an object's toString", async () => {
    const native = await checkModel(getSource(22, { isObjectAdded: true }), "differential");
    expect(native.message).toContain("too much: 23");
    expect(getCounts(native)).toEqual(
      getCounts(await checkModel(getSource(22, { isObjectAdded: true }), "off")),
    );
  });
});

describe("starts each of a library's checked calls from the loaded heap", () => {
  const getSource = (most: number) =>
    `const marked = new WeakSet<object>();
export const mark = (a: 0 | 1 | 2) => {
  const box = { a };
  if (marked.has(box)) throw new Error("marked before: " + a);
  marked.add(box);
  if (a > ${most}) throw new Error("too much: " + a);
  return a;
};
`;

  it("agrees with JS.tla without seeing an earlier call's writes", async () => {
    const native = await checkModel(getSource(2), "differential");
    expect(getEntries(native, "AssumedOf compared")).toBeGreaterThan(1);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(2), "off")));
  });

  it("stops where JS.tla stops on another result", async () => {
    const native = await checkModel(getSource(1), "differential");
    expect(native.message).toContain("too much: 2");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(1), "off")));
  });
});

describe("reads what a crossing into JS.tla changed in an object it read before", () => {
  const getSource = (most: number) =>
    `export const step = (n: 0 | 1 | 2) => {
  const items = [n, n + 1, n + 2];
  const boxes = [{ value: n }, { value: n + 1 }];
  const first = items[0] + boxes[0].value;
  items.shift();
  boxes.reverse();
  const total = first + items[0] + items.length + boxes[0].value;
  if (total > ${most}) throw new Error("too much: " + total);
  return total;
};
`;

  it("agrees with JS.tla", async () => {
    const native = await checkModel(getSource(12), "differential");
    expect(native.status).toBe("success");
    expect(getCrossed(native, ["ArrayBuiltin"])).not.toEqual([]);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(12), "off")));
  });

  it("stops where JS.tla stops on another result", async () => {
    const native = await checkModel(getSource(11), "differential");
    expect(native.message).toContain("too much: 12");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(11), "off")));
  });
});

describe("makes and throws errors natively", () => {
  const getSource = (most: number) =>
    `const make = (n: number) => [n, n + 1];
export const step = (n: 0 | 1 | 2) => {
  let total = 0;
  for (const value of make(n)) total += value;
  let text = "";
  try {
    if (total > 2) throw new Error("big " + total);
    throw new TypeError("small");
  } catch (error) {
    const caught = error as Error;
    text = (caught instanceof TypeError ? "T" : "E") + caught.message + caught.name;
  }
  const plain = Error("plain");
  if (text.length + total > ${most}) throw new RangeError("too much: " + (text.length + total));
  return text.length + plain.message.length;
};
`;
  const PORTED = ["ErrorBuiltin", "NativeErrorBuiltin", "ThrowAtThen", "ForInOfHeadThen"];

  it("agrees with JS.tla without crossing into it", async () => {
    const native = await checkModel(getSource(16), "differential");
    expect(native.status).toBe("success");
    expect(getCrossed(native, PORTED)).toEqual([]);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(16), "off")));
  });

  it("stops where JS.tla stops on another result", async () => {
    const native = await checkModel(getSource(15), "differential");
    expect(native.message).toContain("too much: 16");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(15), "off")));
  });
});

describe("reads an error's message natively", () => {
  const HIDDEN = `const getHidden = () => {
  try {
    decodeURIComponent("%");
  } catch (error) {
    return error;
  }
};
const hidden = getHidden();
`;
  const reads = `const seen = [];
const own = new Error("own");
const heir = Object.create(new Error("inherited"));
class Named extends Error {
  get message() {
    seen.push(this === named);
    return "getter";
  }
}
const named = new Named();
const trapped = new Proxy(own, {
  get: (target, key, receiver) => {
    seen.push(key, receiver === trapped);
    return Reflect.get(target, key, receiver) + " by proxy";
  },
});
const given = Object.create(hidden, { message: { get: () => "given" } });
const results = [own.message, heir.message, named.message, trapped.message, new Proxy(heir, {}).message, new Error().message, given.message, Object.create(given).message, seen].join();
`;
  const node: unknown = runInNewContext(`${HIDDEN}${reads}results;`);
  const getSource = (expected: string) =>
    `${HIDDEN}${reads}if (results !== ${JSON.stringify(expected)}) throw new Error("wrong: " + results);`;

  it("agrees with Node and JS.tla on a getter, an inherited message and a proxy", async () => {
    expect(node).toBe("own,inherited,getter,own by proxy,inherited,,given,given,true,message,true");
    const native = await checkTest262Script(getSource(String(node)), "differential");
    expect(native.message).toBeUndefined();
    expect(getNativeFallbacks(native)).toEqual([]);
    expect(getCounts(native)).toEqual(
      getCounts(await checkTest262Script(getSource(String(node)), "off")),
    );
    const wrong = await checkTest262Script(getSource(""), "differential");
    expect(wrong.message).toContain("the script threw an exception");
  });

  it.each([
    "hidden.message;",
    "Object.create(hidden).message;",
    "new Proxy(hidden, {}).message;",
    "Object.create(new Proxy(hidden, {})).message;",
  ])("stops at %s, whose message Node writes, as JS.tla does", async (read) => {
    const native = await checkTest262Script(`${HIDDEN}${read}`, "differential");
    expect(native.message).toContain(
      "tla-ts can't read the message that Node writes for an error it throws",
    );
    expect(getCounts(native)).toEqual(
      getCounts(await checkTest262Script(`${HIDDEN}${read}`, "off")),
    );
  });
});

describe("parses string prefixes in the step engine", () => {
  it("reads the sign, prefix and radix without calling NumberGlobalBuiltin", async () => {
    const source = `if (parseInt("  -0x2A!") !== -42) throw new Error("hexadecimal");
if (Number.parseInt("1z?", 36) !== 71) throw new Error("base 36");
if (!Object.is(parseInt("-000", 10), -0)) throw new Error("negative zero");
if (!Number.isNaN(parseInt("2", 2))) throw new Error("invalid digit");`;
    const native = await checkTest262Script(source, "differential");
    expect(native.status).toBe("success");
    expect(getEntries(native, "Program")).toBeGreaterThan(0);
    expect(getNativeFallbacks(native)).toEqual([]);
    expect(getCrossed(native, ["NumberGlobalBuiltin"])).toEqual([]);
    expect(getCounts(native)).toEqual(getCounts(await checkTest262Script(source, "off")));
  });

  it("keeps ESNumber's rounding for a base 36 integer beyond the safe range", async () => {
    const source = `if (parseInt("zzzzzzzzzzr", 36) !== 131621703842267120) throw new Error("rounding");`;
    const native = await checkTest262Script(source, "differential");
    expect(native.status).toBe("success");
    expect(getCrossed(native, ["NumberGlobalBuiltin"])).toHaveLength(1);
    expect(getCounts(native)).toEqual(getCounts(await checkTest262Script(source, "off")));
  });
});

describe("compares two strings natively", () => {
  const getSource = (expected: number) =>
    `const words = ["", "a", "ab", "b", "B", "\\u{1F600}", "\\uFF61"];
export const rank = (n: 0 | 1 | 2 | 3 | 4 | 5 | 6) => {
  const word = words[n];
  let below = 0;
  for (const other of words) {
    if (other < word) below += 1;
    if (other > word) below += 10;
    if (other <= word) below += 100;
    if (other >= word) below += 1000;
  }
  if (n === 5 && below !== ${expected}) throw new Error("wrong: " + below);
  return below;
};
`;

  it("agrees with JS.tla without crossing into it", async () => {
    const native = await checkModel(getSource(2615), "differential");
    expect(native.status).toBe("success");
    expect(getCrossed(native, ["RelationalRightThen"])).toEqual([]);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(2615), "off")));
  });

  it("stops where JS.tla stops on another result", async () => {
    const native = await checkModel(getSource(2616), "differential");
    expect(native.message).toContain("wrong: 2615");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(2616), "off")));
  });
});

describe("reads an array whose prototype turns into a proxy partway through", () => {
  const VISITED =
    "forEach:undefined:1;undefined;3;:0.2:1|map:0.1.2::0.2:1|slice:0.1.2::0.2:1|reduce:1;undefined;3;::0.2:1|sort:1.3.undefined::0.1.2:1";
  const getSource = (expected: string) =>
    `const run = (method: string) => {
  const log: string[] = [];
  const proxy = new Proxy(Array.prototype, {
    has: (target, key) => {
      log.push(String(key));
      return key === "1" || Reflect.has(target, key);
    },
  });
  const items: unknown[] = [];
  items[2] = 3;
  Object.defineProperty(items, 0, {
    get: () => {
      Object.setPrototypeOf(items, proxy);
      return 1;
    },
    set: () => {},
    configurable: true,
    enumerable: true,
  });
  let seen = "";
  const result =
    method === "forEach"
      ? items.forEach((value) => {
          seen += \`\${String(value)};\`;
        })
      : method === "map"
        ? Object.keys(items.map((value) => String(value))).join(".")
        : method === "slice"
          ? Object.keys(items.slice(0)).join(".")
          : method === "reduce"
            ? items.reduce((total, value) => \`\${String(total)}\${String(value)};\`, "")
            : items.sort().map((value) => String(value)).join(".");
  return \`\${method}:\${String(result)}:\${seen}:\${Object.keys(items).join(".")}:\${log.join(",")}\`;
};
export const visit = (n: 0 | 1) => {
  const summary = ["forEach", "map", "slice", "reduce", "sort"].map(run).join("|");
  if (summary !== "${expected}") throw new Error("wrong: " + summary);
  return n;
};
`;

  it("asks the proxy, as Node and JS.tla do", async () => {
    const native = await checkModel(getSource(VISITED), "differential");
    expect(native.status).toBe("success");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(VISITED), "off")));
  });

  it("stops where JS.tla stops on another result", async () => {
    const native = await checkModel(getSource(`${VISITED}!`), "differential");
    expect(native.message).toContain(`wrong: ${VISITED}`);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(`${VISITED}!`), "off")));
  });
});

describe("enters a block scope natively", () => {
  const getSource = (expected: string) =>
    `export const scope = (n: 0 | 1) => {
  const x = n;
  const read: (() => unknown)[] = [];
  {
    const y = n + 2;
    const early = () => y;
    {
      const y = n + 5;
      read.push(() => y);
    }
    read.push(early);
    for (let i = 0; i < 2; i++) {
      const y = i + 3;
      read.push(() => y * 10 + i);
    }
    for (const y of [7, 8]) read.push(() => y);
    try {
      throw 9;
    } catch (y) {
      read.push(() => y);
    }
    read.push(() => y);
  }
  read.push(() => x);
  const seen = read.map((get) => String(get())).join(",");
  if (n === 1 && seen !== "${expected}") throw new Error("wrong: " + seen);
  return seen;
};
`;
  const SEEN = "6,3,30,41,7,8,9,3,1";

  it("agrees with Node and JS.tla without calling into JS.tla", async () => {
    const native = await checkModel(getSource(SEEN), "differential");
    expect(native.status).toBe("success");
    expect(native.fallbacks).toEqual([]);
    expect(native.pureCrossingSites.filter((entry) => entry[0] === "WithLex@ESRuntime")).toEqual(
      [],
    );
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(SEEN), "off")));
  });

  it("stops where JS.tla stops on another result", async () => {
    const native = await checkModel(getSource(`${SEEN}!`), "differential");
    expect(native.message).toContain(`wrong: ${SEEN}`);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(`${SEEN}!`), "off")));
  });
});

describe("computes with BigInts natively", () => {
  const getSource = (expected: string) =>
    `const values = [0n, 1n, -1n, 7n, -32768n, 9007199254740995n, -123456789012345678901234567890n];
export const mix = (n: 0 | 1 | 2) => {
  let check = 0n;
  let less = 0;
  for (const left of values) {
    for (const right of values) {
      check = (check * 31n + left + right) % 1000000007n;
      check = (check * 31n + left - right) % 1000000007n;
      check = (check * 31n + left * right * BigInt(n + 1)) % 1000000007n;
      check = (check * 31n + BigInt(Number(left * right))) % 1000000007n;
      if (right !== 0n) check = (check * 31n + left / right + left % right) % 1000000007n;
      check = (check * 31n - left + ~right) % 1000000007n;
      if (left < right) less += 1;
      if (left > right) less += 10;
      if (left <= right) less += 100;
      if (left >= right) less += 1000;
    }
  }
  const summary = \`\${Number(check)}|\${less}\`;
  if (n === 2 && summary !== "${expected}") throw new Error("wrong: " + summary);
  return summary;
};
`;
  const PORTED = ["BinaryRightThen", "RelationalRightThen", "UnaryThen", "NumberBuiltin"];

  it("agrees with JS.tla without crossing into it", async () => {
    const native = await checkModel(getSource("966503571|31031"), "differential");
    expect(native.status).toBe("success");
    expect(getCrossed(native, PORTED)).toEqual([]);
    expect(getCounts(native)).toEqual(
      getCounts(await checkModel(getSource("966503571|31031"), "off")),
    );
  });

  it("stops where JS.tla stops on another result", async () => {
    const native = await checkModel(getSource("966503571|31030"), "differential");
    expect(native.message).toContain("wrong: 966503571|31031");
    expect(getCounts(native)).toEqual(
      getCounts(await checkModel(getSource("966503571|31030"), "off")),
    );
  });
});

describe("multiplies two BigInts too large for JS.tla", () => {
  const source = `
export const multiply = () => {
  const factor = 1n << 1000000n;
  const product = (factor - 12345n) * (factor + 6789n);
  if (product % 1000007n !== 631496n) throw new Error("wrong");
  return true;
};
`;

  it("gives V8's product natively", async () => {
    expect((await checkModel(source, "on")).status).toBe("success");
  });

  it("stops in JS.tla", async () => {
    expect((await checkModel(source, "off")).message).toContain(
      "tla-ts can't multiply two BigInts of more than 983,025 bits",
    );
  });

  it("multiplies in JS.tla where only one of them is too large", async () => {
    const oneLarge = `
export const multiply = () => {
  const factor = 1n << 1000000n;
  if ((factor * 3n) >> 999999n !== 6n || (-5n * factor) >> 999999n !== -10n) throw new Error("wrong");
  return true;
};
`;
    expect((await checkModel(oneLarge, "off")).status).toBe("success");
    expect((await checkModel(oneLarge.replace("6n", "7n"), "off")).message).toContain("wrong");
  });
});

describe("raises a BigInt to a power too large for JS.tla", () => {
  const getSource = (expression: string, value: string) => `
export const raise = () => {
  const rest = (${expression}) % 1000007n;
  if (rest !== ${value}) throw new Error("wrong: " + rest);
  return true;
};
`;

  it.each([
    ["3n ** 1000000n", "81323n"],
    ["3n ** 1000001n", "243969n"],
    ["4n ** 1000001n", "599907n"],
    ["3n ** 1300000n", "486002n"],
    ["(-7n) ** 1000001n", "-595013n"],
  ])("gives V8's value of %s natively", async (expression, value) => {
    expect((await checkModel(getSource(expression, value), "on")).status).toBe("success");
    expect((await checkModel(getSource(expression, "0n"), "on")).message).toContain(
      `wrong: ${value.slice(0, -1)}`,
    );
  });

  it.each([
    ["(-1n) ** 1065000000n", "1n", 0],
    ["(-1n) ** 1065000001n", "-1n", 1],
    ["1n ** 532500000n", "1n", 0],
    ["1n ** 532500001n", "1n", 1],
    ["0n ** (10n ** 30n)", "0n", 0],
    ["1n ** (10n ** 30n)", "1n", 1],
    ["(-1n) ** (10n ** 30n + 1n)", "-1n", 1],
  ])("computes %s natively up to its size limit", async (expression, value, crossed) => {
    const native = await checkModel(getSource(expression, value), "differential");
    expect(native.status).toBe("success");
    expect(getCrossed(native, ["BinaryRightThen"])).toHaveLength(crossed);
  });

  it("stops at the first power of 3n over that limit", async () => {
    const native = await checkModel(getSource("3n ** 355000001n", "0n"), "on");
    expect(native.message).toContain("tla-ts can't multiply two BigInts of more than 983,025 bits");
  });

  it("throws Node's RangeError for a huge exponent", async () => {
    const source = `
export const raise = () => {
  try {
    return String(3n ** (10n ** 30n));
  } catch (error) {
    const name = (error as Error).name;
    if (name !== "RangeError") throw new Error("wrong: " + name);
    return name;
  }
};
`;
    const native = await checkModel(source, "differential");
    expect(native.status).toBe("success");
    expect(getCrossed(native, ["BinaryRightThen"])).toHaveLength(1);
    expect(
      (await checkModel(source.replace('!== "RangeError"', '!== "TypeError"'), "on")).message,
    ).toContain("wrong: RangeError");
  });

  it.each(["4n ** 1000001n", "3n ** 1300000n"])("stops at %s in JS.tla", async (expression) => {
    const source = `
export const raise = () => {
  try {
    if (${expression} === 0n) throw new Error("zero");
  } catch {
    throw new Error("caught");
  }
  return true;
};
`;
    expect((await checkModel(source, "off")).message).toContain(
      "tla-ts can't multiply two BigInts of more than 983,025 bits",
    );
  });
});

describe("raises, shifts and masks BigInts natively", () => {
  const getSource = (expected: string) =>
    `const values = [0n, 1n, -1n, 7n, -32768n, 9007199254740995n, -123456789012345678901234567890n];
const amounts = [0n, 1n, 14n, 15n, 16n, 61n];
export const mix = (n: 0 | 1) => {
  let check = 0n;
  const add = (value: bigint) => {
    check = (check * 31n + value) % 1000000007n;
  };
  for (const left of values) {
    for (const amount of amounts) {
      add(left ** amount);
      add(left << amount);
      add(left >> amount);
      add(left << -amount);
      add(left >> -amount);
    }
    for (const right of values) {
      add(left & right);
      add(left | right);
      add(left ^ right);
    }
  }
  let compound = 5n;
  compound **= 3n;
  compound <<= 20n;
  compound >>= 3n;
  compound |= 6n;
  compound &= -5n;
  compound ^= 99n;
  const summary = \`\${check}|\${compound}\`;
  if (n === 1 && summary !== "${expected}") throw new Error("wrong: " + summary);
  return summary;
};
`;
  const SUMMARY = "-105569415|16384097";
  const PORTED = ["BinaryRightThen", "CompoundThen"];

  it("agrees with JS.tla without crossing into it", async () => {
    const native = await checkModel(getSource(SUMMARY), "differential");
    expect(native.status).toBe("success");
    expect(getCrossed(native, PORTED)).toEqual([]);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(SUMMARY), "off")));
  });

  it("stops where JS.tla stops on another result", async () => {
    const native = await checkModel(getSource(`${SUMMARY}!`), "differential");
    expect(native.message).toContain(`wrong: ${SUMMARY}`);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(`${SUMMARY}!`), "off")));
  });
});

describe("leaves a BigInt operator's errors and huge amounts to JS.tla", () => {
  const source = `const HUGE = 2n ** 70n;
const attempt = (run: () => unknown) => {
  try {
    return String(run());
  } catch (error) {
    return (error as Error).name;
  }
};
export const step = (n: 0 | 1) => {
  const seen = [
    () => 2n ** -1n,
    () => 0n ** -1n,
    () => (-1n) ** (HUGE + 1n),
    () => 3n ** HUGE,
    () => 5n << HUGE,
    () => 5n << -HUGE,
    () => -5n >> HUGE,
    () => 5n >> -HUGE,
    () => 1n >>> 1n,
    () => 1n ** (n as unknown as bigint),
    () => (n as unknown as bigint) & 1n,
    () => 1n << (n as unknown as bigint),
  ].map(attempt).join(",");
  if (seen !== "RangeError,RangeError,-1,RangeError,RangeError,0,-1,RangeError,TypeError,TypeError,TypeError,TypeError") throw new Error("wrong: " + seen);
  return seen;
};
`;

  it("agrees with JS.tla", async () => {
    const native = await checkModel(source, "differential");
    expect(native.message).toBeUndefined();
    expect(getCrossed(native, ["BinaryRightThen"])).not.toEqual([]);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(source, "off")));
  });
});

describe("keeps BigInts of one to fourteen limbs as JS.tla does", () => {
  const getSource = (expected: string) =>
    `let edges: bigint[] = [];
export const grow = (n: 0 | 1) => {
  let power = 1n;
  let check = 0n;
  edges = [];
  for (let limb = 0; limb < 14; limb++) {
    edges.push(power - 1n, power, -power - 1n, power * 21845n);
    power *= 32768n;
  }
  for (const value of edges) check = (check * 31n + value) % 1000000007n;
  if (n === 1 && check !== ${expected}) throw new Error("wrong: " + check);
  return Number(check);
};
`;

  it("agrees with JS.tla on each value in the state", async () => {
    const native = await checkModel(getSource("43708422n"), "differential");
    expect(native.message).toBeUndefined();
    expect(getCrossed(native, ["BinaryRightThen"])).toEqual([]);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource("43708422n"), "off")));
  });

  it("stops where JS.tla stops on another result", async () => {
    const native = await checkModel(getSource("43708423n"), "differential");
    expect(native.message).toContain("wrong: 43708422");
  });
});

describe("reads the type of a BigInt natively", () => {
  const getSource = (expected: string) =>
    `const values: unknown[] = [0n, -123456789012345678901234567890n, 1, "x", undefined, null, true, Symbol.iterator, {}, () => 0];
export const kinds = (n: 0 | 1) => {
  const summary = values.map((value) => typeof value).join(",");
  if (n === 1 && summary !== "${expected}") throw new Error("wrong: " + summary);
  return summary;
};
`;
  const KINDS = "bigint,bigint,number,string,undefined,object,boolean,symbol,object,function";

  it("agrees with JS.tla without crossing into it", async () => {
    const native = await checkModel(getSource(KINDS), "differential");
    expect(native.status).toBe("success");
    expect(native.fallbacks).toEqual([]);
    expect(getCrossed(native, ["TypeofThen"])).toEqual([]);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(KINDS), "off")));
  });

  it("stops where JS.tla stops on another result", async () => {
    const native = await checkModel(getSource(`${KINDS}!`), "differential");
    expect(native.message).toContain(`wrong: ${KINDS}`);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(`${KINDS}!`), "off")));
  });
});

describe("compares BigInts of many limbs natively", () => {
  const getSource = (expected: number) =>
    `const values = [2n ** 3000n, 2n ** 3000n + 1n, -(2n ** 3000n), 3n * 2n ** 2999n, 2n ** 3000n + 2n ** 1500n, 5n];
export const compare = (n: 0 | 1) => {
  let less = 0;
  for (const left of values) {
    for (const right of values) {
      if (left < right) less += 1;
      if (left > right) less += 10;
      if (left <= right) less += 100;
      if (left >= right) less += 1000;
    }
  }
  if (n === 1 && less !== ${expected}) throw new Error("wrong: " + less);
  return less;
};
`;

  it("agrees with JS.tla without crossing into it", async () => {
    const native = await checkModel(getSource(23265), "differential");
    expect(native.status).toBe("success");
    expect(getCrossed(native, ["RelationalRightThen"])).toEqual([]);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(23265), "off")));
  });
});

describe("pops and shortens an array natively", () => {
  const POPPED = "true,two,1,|0|0|undefined|0|2|2|false|3|1|6|1";
  const getSource = (expected: string, last: string) =>
    `let kept: number[] = [];
export const drain = (n: 0 | 1 | 2) => {
  const items: unknown[] = [1, "two", true];
  let popped = "";
  for (let index = 0; index <= n; index++) popped += String(items.pop()) + ",";
  const empty: number[] = [];
  const none = empty.pop();
  const cut = [0, 1, 2, 3, 4];
  cut.length = 2;
  const grown = [0];
  grown.length = 3;
  const sparse: number[] = [];
  sparse[3000000000] = 1;
  sparse[5] = 2;
  sparse.length = 6;
  const summary = \`\${popped}|\${items.length}|\${Object.keys(items).length}|\${String(none)}|\${empty.length}|\${cut.length}|\${Object.keys(cut).length}|\${2 in cut}|\${grown.length}|\${Object.keys(grown).length}|\${sparse.length}|\${Object.keys(sparse).length}\`;
  if (n === 2 && summary !== "${expected}") throw new Error("wrong: " + summary);
  if (n === 2) {
    kept = [7, 8, 9];
    ${last}
  }
  return summary;
};
`;
  const POP = `Object.defineProperty(kept, "length", { writable: false });
    kept.pop();`;
  const SHORTEN = `Object.defineProperty(kept, 1, { configurable: false });
    kept.length = 0;`;

  it("agrees with JS.tla without crossing into it", async () => {
    const native = await checkModel(getSource(POPPED, POP), "differential");
    expect(native.message).toContain("Cannot assign to read only property 'length'");
    expect(getCrossed(native, ["ArrayBuiltin", "DefineOwnProperty"])).toEqual([]);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(POPPED, POP), "off")));
  });

  it("stops shortening at an element it can't delete, as JS.tla does", async () => {
    const native = await checkModel(getSource(POPPED, SHORTEN), "differential");
    expect(getCrossed(native, ["DefineOwnProperty"])).toEqual([]);
    expect(getCounts(native)).toEqual(
      getCounts(await checkModel(getSource(POPPED, SHORTEN), "off")),
    );
  });

  it("stops where JS.tla stops on another result", async () => {
    const native = await checkModel(getSource(`${POPPED}!`, POP), "differential");
    expect(native.message).toContain(`wrong: ${POPPED}`);
  });
});

describe("splices an array natively", () => {
  const SPLICED =
    "3:_.2.3./3:0._.5.|0:/8:0.7.8._.2.3._.5.|2:3._./6:0._.2.x.y.5.|4:2.3._.5./2:0._.|0:/6:0._.2.3._.5.|6:0._.2.3._.5./0:|0:/7:6.0._.2.3._.5.|0:/7:0.2._.2.3._.5.|";
  const getSource = (expected: string, last: string) =>
    `let kept: number[] = [];
const show = (items: unknown[]) => {
  let text = \`\${items.length}:\`;
  for (let index = 0; index < items.length; index++) {
    text += index in items ? \`\${String(items[index])}.\` : "_.";
  }
  return text;
};
export const cut = (n: 0 | 1 | 2) => {
  const splices = [
    (items: unknown[]) => items.splice(1, 3),
    (items: unknown[]) => items.splice(1, 0, 7, 8),
    (items: unknown[]) => items.splice(-3, 2, "x", "y"),
    (items: unknown[]) => items.splice(n),
    (items: unknown[]) => items.splice(),
    (items: unknown[]) => items.splice(Number.NaN, Number.POSITIVE_INFINITY),
    (items: unknown[]) => items.splice(Number.NEGATIVE_INFINITY, -1, 6),
    (items: unknown[]) => items.splice(1.7, undefined, 2),
  ];
  let summary = "";
  for (const splice of splices) {
    const items: unknown[] = [0, , 2, 3, , 5];
    const removed = splice(items);
    summary += \`\${show(removed)}/\${show(items)}|\`;
  }
  if (n === 2 && summary !== "${expected}") throw new Error("wrong: " + summary);
  if (n === 2) {
    kept = [7, 8, 9, 10];
    ${last}
  }
  return summary;
};
`;
  const DELETE = `Object.defineProperty(kept, 2, { configurable: false });
    try {
      kept.splice(0, 2);
    } catch (error) {
      throw new Error((error as Error).name + " at length " + kept.length);
    }`;
  const LENGTH = `Object.defineProperty(kept, "length", { writable: false });
    kept.splice(1, 1);`;

  it("agrees with JS.tla without crossing into it", async () => {
    const native = await checkModel(getSource(SPLICED, LENGTH), "differential");
    expect(native.message).toContain("Cannot assign to read only property 'length'");
    expect(getCrossed(native, ["ArrayBuiltin"])).toEqual([]);
    expect(getCounts(native)).toEqual(
      getCounts(await checkModel(getSource(SPLICED, LENGTH), "off")),
    );
  });

  it("throws at an element it can't delete, as JS.tla does", async () => {
    const native = await checkModel(getSource(SPLICED, DELETE), "differential");
    expect(native.message).toContain("TypeError at length 4");
    expect(getCrossed(native, ["ArrayBuiltin"])).toEqual([]);
    expect(getCounts(native)).toEqual(
      getCounts(await checkModel(getSource(SPLICED, DELETE), "off")),
    );
  });

  it("stops where JS.tla stops on another result", async () => {
    const native = await checkModel(getSource(`${SPLICED}!`, LENGTH), "differential");
    expect(native.message).toContain(`wrong: ${SPLICED}`);
  });
});

describe("closes an iterator without a return method natively", () => {
  const getSource = (most: number) =>
    `export const find = (n: 0 | 1 | 2) => {
  let total = 0;
  for (const value of [n, n + 1, n + 2]) {
    if (value > n) break;
    total += value;
  }
  for (const [key] of new Map([[n, 1], [n + 1, 2]])) {
    total += key;
    break;
  }
  const custom = {
    [Symbol.iterator]: () => ({ next: () => ({ done: false, value: n }), return: null }),
  };
  for (const value of custom) {
    total += value;
    break;
  }
  const make = function* () {
    try {
      yield n;
      yield n + 1;
    } finally {
      total += 100;
    }
  };
  for (const value of make()) {
    total += value;
    break;
  }
  try {
    Array.from(new Set([n, n + 1]), (value) => {
      if (value > n) throw new Error("stop");
      return value;
    });
  } catch {
    total += 1000;
  }
  if (total > ${most}) throw new Error("too much: " + total);
  return total;
};
`;

  it("agrees with JS.tla, crossing only to call a return method", async () => {
    const native = await checkModel(getSource(1108), "differential");
    expect(native.status).toBe("success");
    expect(getCrossed(native, ["ForInOfClose"])).toEqual([["ForInOfClose@ESRuntime", 3]]);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(1108), "off")));
  });

  it("stops where JS.tla stops on another result", async () => {
    const native = await checkModel(getSource(1107), "differential");
    expect(native.message).toContain("too much: 1108");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(1107), "off")));
  });
});

describe("loops over a Map's and a Set's iterators natively", () => {
  const getSource = (expected: string) =>
    `const map = new Map([["a", 1], ["b", 2], ["c", 3]]);
const set = new Set(["x", "y"]);
const seen = [];
for (const [key, value] of map) {
  seen.push(key + value);
  if (key === "a") map.delete("b");
  if (key === "c" && value === 3) map.set("d", 4);
}
for (const key of map.keys()) seen.push(key);
for (const value of map.values()) seen.push(value);
for (const [key, value] of set.entries()) seen.push(key + value);
const values = set.values();
for (const value of values) {
  seen.push(value);
  break;
}
seen.push(...values);
set.add("z");
seen.push([...values].length, values.next().done);
const mapNext = map[Symbol.iterator]().next;
const borrowed = { [Symbol.iterator]: () => ({ __proto__: set.values(), next: mapNext }) };
try {
  for (const value of borrowed) seen.push(value);
} catch (error) {
  seen.push(error instanceof TypeError);
}
const prototype = Object.getPrototypeOf(set.values());
const next = prototype.next;
prototype.next = function () {
  const result = next.call(this);
  return { value: result.value + "!", done: result.done };
};
seen.push(...set);
prototype.next = next;
const text = seen.join(" ");
if (text !== "${expected}") throw new Error(text);
`;
  const EXPECTED = "a1 c3 d4 a c d 1 3 4 xx yy x y 0 true true x! y! z!";

  it("agrees with Node and JS.tla", async () => {
    expect(spawnSync(process.execPath, ["-e", getSource(EXPECTED)]).status).toBe(0);
    const native = await checkTest262Script(getSource(EXPECTED), "differential");
    expect(native.status).toBe("success");
    const off = await checkTest262Script(getSource(EXPECTED), "off");
    expect(getCounts(native)).toEqual(getCounts(off));
  });

  it("throws where Node throws on another result", async () => {
    const wrong = getSource(EXPECTED.replace("y 0", "y 1 z"));
    const node = spawnSync(process.execPath, ["-e", wrong], { encoding: "utf8" });
    expect(node.stderr).toContain(`Error: ${EXPECTED}`);
    const native = await checkTest262Script(wrong, "differential");
    expect(native.message).toContain("the script threw an exception");
  });
});

describe("destructures an array natively", () => {
  const getSource = (expected: number) =>
    `const pairs: [string, number][] = [["a", 1], ["bb", 2], ["ccc", 3]];
export const unpack = (n: 0 | 1 | 2) => {
  let closed = 0;
  const counted: Iterable<number> = {
    [Symbol.iterator]() {
      let index = 0;
      return {
        next: () => ({ value: index++, done: index > 3 }) as IteratorResult<number>,
        return: () => {
          closed += 1;
          return { value: undefined, done: true } as IteratorResult<number>;
        },
      };
    },
  };
  const [name, size] = pairs[n];
  const triple: number[] = [n, n + 1, n + 2];
  const [first, , third, fourth = 10 * n] = triple;
  const [[inner]] = [[size]];
  const [left, right] = counted;
  const [, , , beyond = 7] = counted;
  const total =
    name.length + size + first + third + fourth + inner + left + right + beyond + closed;
  if (n === 2 && total !== ${expected}) throw new Error("wrong: " + total);
  return total;
};
`;
  const PORTED = [
    "Pattern",
    "GetIterator",
    "ResolveBindingIn",
    "IteratorNextForBinding",
    "IteratorBindThen",
    "WithIt",
  ];

  it("agrees with JS.tla without crossing into it", async () => {
    const native = await checkModel(getSource(44), "differential");
    expect(native.status).toBe("success");
    expect(getCrossed(native, PORTED)).toEqual([]);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(44), "off")));
  });

  it("stops where JS.tla stops on another result", async () => {
    const native = await checkModel(getSource(45), "differential");
    expect(native.message).toContain("wrong: 44");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(45), "off")));
  });
});

describe("converts an argument after one whose construction wrote but made nothing", () => {
  const source = `class Box {
  readonly value: number;
  constructor(value: number) {
    this.value = value;
  }
}
const boxes = [new Box(0), new Box(1)];
let history = 0;
export const box = (value: 0 | 1): Box => {
  history = (history * 3 + value + 1) % 81;
  return boxes[value];
};
export const pair = (first: Box, second: Box) => {
  const seen = history;
  history = 0;
  return seen + first.value + second.value;
};
`;

  it("agrees with Node and JS.tla on the second construction's state", async () => {
    const node = spawnSync(
      process.execPath,
      ["--input-type=module-typescript", "-e", `${source}console.log(pair(box(0), box(1)));`],
      { encoding: "utf8" },
    );
    expect(node.stdout.trim()).toBe("6");
    const native = await checkModel(source, "differential");
    expect(getEntries(native, "Convert")).toBeGreaterThan(0);
    expect(native.status).toBe("success");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(source, "off")));
  });
});

describe("converts a check's arguments natively", () => {
  const getSource = (constructed: string) =>
    `${constructed}class Box {
  readonly value: number;
  constructor(value: number) {
    this.value = value;
  }
}
export const box = (value: 0 | 1): Box => new Box(value);
export const add = (first: Box, second: Box) => first.value + second.value;
`;

  it("agrees with JS.tla without crossing into it", async () => {
    const native = await checkModel(getSource(""), "differential");
    expect(getEntries(native, "Convert")).toBeGreaterThan(0);
    expect(native.status).toBe("success");
    expect(
      getCrossed(native, ["ModuleAt", "ModelCall", "PathCall", "Completed", "CreateArrayFromList"]),
    ).toEqual([]);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(""), "off")));
  });

  it("constructs an exported class's instances without falling back", async () => {
    const native = await checkModel(getSource("export "), "default");
    const tla = await checkModel(getSource("export "), "off");
    expect(getEntries(native, "Convert")).toBeGreaterThan(0);
    expect(getNativeFallbacks(native)).toEqual([]);
    expect(getCounts(native)).toEqual(getCounts(tla));
    expect(native.rankedCount).toBe(tla.rankedCount);
  });

  it("leaves JS.tla the state it started from where a conversion falls back partway", async () => {
    const source = getSource("export ").replace(
      "this.value = value;",
      'this.value = Number("0".replace(/0/, () => Object(String(value))));',
    );
    const native = await checkModel(source, "default");
    const tla = await checkModel(source, "off");
    expect(getEntries(native, "Convert")).toBeGreaterThan(0);
    expect(native.fallbacks.map((entry) => entry[0])).toContain(
      "native: regexp functional replace non-primitive return",
    );
    expect(getCounts(native)).toEqual(getCounts(tla));
    expect(native.rankedCount).toBe(tla.rankedCount);
  });
});

describe("makes the objects among a check's arguments natively", () => {
  const getSource = (size: 1 | 2) => `interface Options {
  size: 0 | 1;
  constructor: 2;
  __proto__: { flag: boolean };
  nested: { flag: boolean };
}
const describeAll = (value: object) =>
  Reflect.ownKeys(value)
    .map((key) => [String(key), ...Object.values(Object.getOwnPropertyDescriptor(value, key)!)].join(":"))
    .join();
export const read = (
  options: Options,
  numbered: { 10: 0 | 1; 2: 0 | 1 },
  table: Record<string, 0>,
  optional: { note?: "a" },
) => {
  if (Object.getPrototypeOf(options) !== Object.prototype) throw new Error("not a plain object");
  options.nested.flag = !options.nested.flag;
  if ((options.size as number) === ${size} && numbered[2] === 1 && numbered[10] === 0 && options.nested.flag) {
    if (Object.keys(table).length === 3 && !("note" in optional) && options.__proto__.flag) {
      throw new Error([options.nested, numbered, table, optional, options].map(describeAll).join("; "));
    }
  }
};
`;
  const FOUND =
    "flag:true:true:true:true; 2:1:true:true:true,10:0:true:true:true; a:0:true:true:true,b:0:true:true:true,:0:true:true:true; ; size:1:true:true:true,constructor:2:true:true:true,__proto__:[object Object]:true:true:true,nested:[object Object]:true:true:true";

  it("agrees with JS.tla without crossing into it", async () => {
    const native = await checkModel(getSource(2), "differential");
    expect(getEntries(native, "Convert")).toBeGreaterThan(0);
    expect(native.status).toBe("success");
    expect(
      native.pureCrossingSites.filter((entry) => entry[0] === "WithDataProps@ESRuntime"),
    ).toEqual([]);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(2), "off")));
  });

  it("gives each property the order, value and attributes that Node gives it", async () => {
    const call =
      'read({ size: 1, constructor: 2, ["__proto__"]: { flag: true }, nested: { flag: false } }, { 10: 0, 2: 1 }, { a: 0, b: 0, "": 0 }, {});';
    const node = spawnSync(
      process.execPath,
      [
        "--input-type=module-typescript",
        "-e",
        `${getSource(1)}try { ${call} } catch (error) { console.log((error as Error).message); }`,
      ],
      { encoding: "utf8" },
    );
    expect(node.stdout.trim()).toBe(FOUND);
    const native = await checkModel(getSource(1), "default");
    expect(native.message).toContain(FOUND);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(1), "off")));
  });
});

describe("converts a type predicate", () => {
  const source = `export const check = (isOne: (value: 1 | 2) => value is 1) => {
  if (!isOne(1) || isOne(2)) throw new Error("wrong predicate");
  return 1;
};
`;

  it("reads the current state natively", async () => {
    const native = await checkModel(source, "differential");
    expect(native.status).toBe("success");
    expect(getEntries(native, "Convert")).toBeGreaterThan(0);
    expect(native.fallbacks.filter((entry) => entry[0].startsWith("native: Convert"))).toEqual([]);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(source, "off")));
  });

  it("builds the guard's answers without the interpreter", async () => {
    const native = await checkModel(source, "differential");
    expect(getNativeFallbacks(native)).toEqual([]);
  });

  it("stops where Node and JS.tla stop on a guard that throws", async () => {
    const throwing = source.replace("!isOne(1) || isOne(2)", "isOne(1) && !isOne(2)");
    const node = spawnSync(
      process.execPath,
      ["--input-type=module-typescript", "-e", `${throwing}check((value) => value === 1);`],
      { encoding: "utf8" },
    );
    expect(node.stderr).toContain("wrong predicate");
    const native = await checkModel(throwing, "differential");
    expect(native.message).toContain("wrong predicate");
    expect(getNativeFallbacks(native)).toEqual([]);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(throwing, "off")));
  });
});

describe("captures record fields in a callback's converter", () => {
  const KEY_ORDER_FALLBACKS = [["native: SetToSeq@ProgramCode: a fragment of no state", 1]];
  const source = `export const check = (get: (value: 1 | 2) => 3) => {
  if (get(1) + get(2) !== 6) throw new Error("wrong table");
  return 1;
};
`;

  it("reads the converted keys and results natively", async () => {
    const native = await checkModel(source, "differential");
    expect(native.status).toBe("success");
    expect(getEntries(native, "Convert")).toBeGreaterThan(0);
    expect(getNativeFallbacks(native)).toEqual(KEY_ORDER_FALLBACKS);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(source, "off")));
  });

  it("falls back when the table reads an older state", async () => {
    const change: [string, string] = [
      "va == NewArray(ka.s, e.args)",
      String.raw`later == NewArray(ka.s, <<>>)
      va == NewArray(later.s, [i \in DOMAIN keyOrder |-> IF ka.s.objs.size < later.s.objs.size THEN e.args[i] ELSE Undefined])`,
    ];
    const native = await checkModel(source, "on", "spec.ts", change);
    const tla = await checkModel(source, "off", "spec.ts", change);
    expect(tla.status).toBe("success");
    expect(getCounts(native)).toEqual(getCounts(tla));
    expect(getNativeFallbacks(native)).toContainEqual([
      expect.stringMatching(/^native: Convert\d+@ProgramCode: a stale state$/),
      1,
    ]);
  });
});

describe("reuses a conversion within one expansion", () => {
  const getSource = (most: number) =>
    `class Box {
  readonly value: number;
  constructor(value: number) {
    this.value = value;
  }
}
let total = 0;
export const box = (value: 0 | 1 | 2): Box => new Box(value);
export const add = (first: Box, second: Box) => {
  total = Math.min(total + first.value + second.value, 6);
  if (total > ${most}) throw new Error("total " + total);
};
`;
  const runNode = (most: number) =>
    spawnSync(
      process.execPath,
      [
        "--input-type=module-typescript",
        "-e",
        `${getSource(most)}add(box(2), box(2));\nadd(box(0), box(1));`,
      ],
      { encoding: "utf8" },
    );

  it("agrees with Node and JS.tla", async () => {
    expect(runNode(6).status).toBe(0);
    const native = await checkModel(getSource(6), "differential");
    expect(native.status).toBe("success");
    expect(getEntries(native, "Convert reused")).toBeGreaterThan(0);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(6), "off")));
    expect(getCounts(await checkModel(getSource(6), "on"))).toEqual(getCounts(native));
  });

  it("stops where Node and JS.tla stop on a larger total", async () => {
    expect(runNode(4).stderr).toContain("Error: total 5");
    const native = await checkModel(getSource(4), "differential");
    expect(native.message).toContain("total 5");
    expect(getEntries(native, "Convert reused")).toBeGreaterThan(0);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(4), "off")));
  });
});

describe("records no conversion that stops on the host's Math.random or clock", () => {
  const getSource = (read: string) =>
    `class Box {
  readonly value: number;
  constructor(value: number) {
    this.value = ${read};
  }
}
let total = 0;
export const box = (value: 0 | 1): Box => new Box(value);
export const add = (first: Box, second: Box) => {
  total = (total + first.value + second.value) % 3;
};
`;

  it.each([
    ["value + Math.random()", "can't read a value made from Math.random"],
    [
      "Date.now() > 5 ? value : 0",
      "can't tell which way a comparison of times the host's clock gives goes outside a step",
    ],
  ])("stops where JS.tla stops on %s", async (read, message) => {
    const native = await checkModel(getSource(read), "differential");
    expect(native.message).toContain(message);
    expect(getEntries(native, "Convert reused")).toBe(0);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(read), "off")));
  });
});

describe("converts a check step's last argument in the call's native run", () => {
  const runNode = (source: string, calls: string) =>
    spawnSync(
      process.execPath,
      ["--input-type=module-typescript", "-e", `${source}console.log(${calls});`],
      { encoding: "utf8" },
    );

  it("agrees with Node and JS.tla where the conversion only makes objects", async () => {
    const source = `class Box {
  readonly value: number;
  constructor(value: number) {
    this.value = value;
  }
}
class Counter {
  count = 0;
  bump(by: number) {
    this.count = (this.count + by) % 4;
    return this.count;
  }
}
const total = new Counter();
export const box = (value: 0 | 1 | 2): Box => new Box(value);
export const pair = (by: 1 | 2, item: Box) => total.bump(by * 2 + item.value);
export const add = (by: 1 | 2) => total.bump(by);
`;
    expect(runNode(source, "pair(2, box(1)), add(2), pair(1, box(0))").stdout).toBe("1 3 1\n");
    const native = await checkModel(source, "differential");
    expect(native.status).toBe("success");
    expect(getEntries(native, "ConvertedStep")).toBeGreaterThan(0);
    expect(getEntries(native, "Convert reused")).toBeGreaterThan(0);
    expect(native.fallbacks.filter((entry) => entry[0].startsWith("native:"))).toEqual([]);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(source, "off")));
  });

  it("agrees with Node and JS.tla where the conversion writes what existed", async () => {
    const source = `class Counter {
  count = 0;
  bump(by: number) {
    this.count = (this.count + by) % 3;
    return this.count;
  }
}
const history = new Counter();
const last = new Counter();
class Box {
  readonly value: number;
  constructor(value: number) {
    history.bump(1);
    this.value = value;
  }
}
export const box = (value: 0 | 1): Box => new Box(value);
export const both = (first: Box, second: Box) => first.value + second.value;
export const read = (item: Box) =>
  item.value + history.count + (item.value === 1 ? last.bump(history.count) : last.count);
`;
    expect(
      runNode(source, "read(box(0)), read(box(1)), read(box(0)), both(box(1), box(0))").stdout,
    ).toBe("1 5 2 1\n");
    const native = await checkModel(source, "differential");
    expect(native.status).toBe("success");
    expect(getEntries(native, "ConvertedStep")).toBeGreaterThan(0);
    expect(getEntries(native, "Convert reused")).toBeGreaterThan(0);
    expect(native.fallbacks.filter((entry) => entry[0].startsWith("native:"))).toEqual([]);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(source, "off")));
  });

  it("takes each way where the call compares times the host's clock gives, as JS.tla does", async () => {
    const source = `class Box {
  readonly value: number;
  constructor(value: number) {
    this.value = value;
  }
}
class Counter {
  count = 0;
  bump(by: number) {
    this.count = (this.count + by) % 4;
    return this.count;
  }
}
const total = new Counter();
export const box = (value: 1 | 2): Box => new Box(value);
export const tick = (item: Box) => {
  if (total.count === 0) return total.bump(item.value);
  const start = performance.now();
  return performance.now() - start > 0 ? total.bump(item.value) : total.count;
};
`;
    expect(runNode(source, "typeof tick(box(1))").stdout).toBe("number\n");
    const native = await checkModel(source, "differential");
    expect(native.status).toBe("success");
    expect(native.fallbacks.map((entry) => entry[0])).toContain(
      "native: a check step that compares times the host's clock gives",
    );
    expect(getCounts(native)).toEqual(getCounts(await checkModel(source, "off")));
  });

  it("prints a fault's trace and nested expressions as JS.tla does", () => {
    const source = `class Box {
  readonly value: number;
  constructor(value: number) {
    this.value = value;
  }
}
class Counter {
  count = 0;
  calls = 0;
  bump(by: number) {
    this.count = (this.count + by) % 7;
    this.calls = Math.min(this.calls + 1, 2);
    const items: number[][] = [[1]];
    return this.calls === 2 && this.count === 4 ? items[1][0] : this.count;
  }
}
const total = new Counter();
export const box = (value: 0 | 1 | 2): Box => new Box(value);
export const pair = (by: 1 | 2, item: Box) => total.bump(by * 2 + item.value);
export const add = (by: 1 | 2) => total.bump(by);
`;
    expect(runNode(source, "pair(1, box(0)), add(2)").stderr).toContain(
      "TypeError: Cannot read properties of undefined (reading '0')",
    );
    const [native, off] = runScript(source, ["on", "off"], "spec.ts");
    expect(off.output).toContain(
      "State 2: <pair(1,[constructed |-> [box |-> <<0>>]]) line 905, col 19 to line 905, col 64 of module ProgramCode>",
    );
    expect(off.output).toContain("3. Line 901, column 3 to line 904, column 72 in ProgramCode");
    expect(native).toEqual(off);
  });

  it("prints the nested expressions of an argument's constructor that throws as JS.tla does", () => {
    const [native, off] = runScript(
      `let total = 0;
class Box {
  readonly value: number;
  constructor(value: number) {
    if (total === 1 && value === 2) throw new RangeError("full");
    this.value = value;
  }
}
export const box = (value: 1 | 2): Box => new Box(value);
export const put = (item: Box) => {
  total = Math.min(total + item.value, 3);
};
`,
      ["on", "off"],
      "spec.ts",
    );
    expect(off.status).toBe(75);
    expect(off.output).toContain("40. Line 775, column 33 to line 775, column 122 in ProgramCode");
    expect(native).toEqual(off);
  });
});

describe("writes to an object whose record a set of arguments built", () => {
  const getSource = (most: number) =>
    `class Counter {
  count: number;
  constructor(count: number) {
    this.count = count;
  }
  bump() {
    this.count += 1;
    return this.count;
  }
}
export const counter = (start: 0 | 1): Counter => new Counter(start);
export const bumpTwice = (counter: Counter) => {
  counter.bump();
  const count = counter.bump();
  if (count > ${most}) throw new Error("too far: " + count);
  return count;
};
`;
  const runNode = (most: number) =>
    spawnSync(
      process.execPath,
      [
        "--input-type=module-typescript",
        "-e",
        `${getSource(most)}for (const start of [0, 1] as const) bumpTwice(counter(start));`,
      ],
      { encoding: "utf8" },
    );

  it("agrees with Node and JS.tla", async () => {
    expect(runNode(3).status).toBe(0);
    const native = await checkModel(getSource(3), "default");
    expect(native.status).toBe("success");
    expect(getCallEntries(native)).toBeGreaterThan(0);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(3), "off")));
  });

  it("stops where Node and JS.tla stop on another result", async () => {
    expect(runNode(2).stderr).toContain("too far: 3");
    const native = await checkModel(getSource(2), "default");
    expect(native.message).toContain("too far: 3");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(2), "off")));
  });
});

describe("reads an object's properties as each state left them once a later state built it", () => {
  const getSource = (most: number) =>
    `const box = { count: 0 };
let shadow = 0;
let ticks = 0;
export const bump = () => {
  if (box.count === 3) return;
  box.count += 1;
  shadow += 1;
  if (box.count > ${most}) throw new Error("too far: " + box.count);
};
export const tick = () => {
  ticks = (ticks + 1) % 2;
  if (box.count !== shadow) throw new Error("read " + box.count + " after writing " + shadow);
};
`;

  it("agrees with JS.tla across sibling states", async () => {
    const native = await checkModel(getSource(3), "default");
    expect(native.status).toBe("success");
    expect(getCallEntries(native)).toBeGreaterThan(0);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(3), "off")));
  });

  it("stops where JS.tla stops on another result", async () => {
    const native = await checkModel(getSource(2), "default");
    expect(native.message).toContain("too far: 3");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(2), "off")));
  });
});

describe("transfers a long string's code units as a tuple", () => {
  it("reads a surrogate pair one code unit at a time without expanding the tuple", () => {
    const units = stringToUnits(`${"a".repeat(1024)}😀`);
    expect(applyFunction(units, 1025)).toBe(0xd83d);
    expect(applyFunction(units, 1026)).toBe(0xde00);
    expect(Object.getOwnPropertyDescriptor(units, "domain")?.get).toBeDefined();
    expect(Object.getOwnPropertyDescriptor(units, "range")?.get).toBeDefined();

    const changed = updateFunction(units, [1025], 0, () => 98);
    expect(applyFunction(changed, 1025)).toBe(98);
    expect(applyFunction(units, 1025)).toBe(0xd83d);
  });

  const getSequences = () =>
    getStandardOperators("Sequences", () => undefined, createRuntime(false), {
      readFile: undefined,
      writeFile: undefined,
      appendFile: undefined,
      makeDirectory: undefined,
    });

  it("reads the length and tail of a long tuple without expanding the source", () => {
    const operators = getSequences();
    const units = stringToUnits(`${"a".repeat(1024)}😀`);
    const length = operators?.find((operator) => operator.name === "Len");
    const tail = operators?.find((operator) => operator.name === "Tail");
    expect(length?.evaluate([units])).toBe(1026);
    const rest = tail?.evaluate([units]);
    expect(rest).toBeInstanceOf(TextUnits);
    expect(rest).toHaveProperty("text", `${"a".repeat(1023)}😀`);
    expect(Object.getOwnPropertyDescriptor(units, "domain")?.get).toBeDefined();
    expect(Object.getOwnPropertyDescriptor(units, "range")?.get).toBeDefined();
  });

  it("stores a short SubSeq as a plain tuple without expanding the source", () => {
    const operators = getSequences();
    const subSeq = operators?.find((operator) => operator.name === "SubSeq");
    const units = stringToUnits(`${"a".repeat(1024)}😀`);
    expect(subSeq?.evaluate([units, 1, 1])).toEqual(stringToUnits("a"));
    expect(subSeq?.evaluate([units, 1, 1024])).toEqual(stringToUnits("a".repeat(1024)));
    expect(subSeq?.evaluate([units, 1025, 1026])).toEqual(stringToUnits("😀"));
    expect(subSeq?.evaluate([units, 1026, 1025])).toEqual(stringToUnits(""));
    const last = subSeq?.evaluate([units, 1026, 1026]);
    expect(last).not.toBeInstanceOf(TextUnits);
    expect(last).toEqual(stringToUnits("\ude00"));
    expect(subSeq?.evaluate([units, 1, 1025])).toBeInstanceOf(TextUnits);
    expect(Object.getOwnPropertyDescriptor(units, "domain")?.get).toBeDefined();
    expect(Object.getOwnPropertyDescriptor(units, "range")?.get).toBeDefined();
  });

  it("preserves its domain and lone surrogates when a worker clones it", () => {
    const text = "a😀\ud800".repeat(1024);
    const tuple = stringToUnits(text);
    const copy = structuredClone(tuple);
    expect(copy.functionClass).toBe("tuple");
    expect([...copy.domain]).toEqual(
      Array.from({ length: text.length }, (_value, index) => index + 1),
    );
    expect(copy.range).toEqual(
      Array.from({ length: text.length }, (_value, index) => text.charCodeAt(index)),
    );
    expect(getValueFingerprint(tuple)).toBe(getValueFingerprint(copy));
    expect(getValueHash(tuple)).toBe(getValueHash(copy));
  });
});

describe("reads a namespace's local, default, star, missing and uninitialized exports natively", () => {
  const read = `const names = ["shared", "fromStar", "default", "missing", "early", "late", "then"];
const summarize = () =>
  names.map((name) => {
    const value = (lib as Record<string, unknown>)[name];
    return name + "=" + (typeof value === "function" ? "f" + value() : String(value));
  }).join(",");
`;
  const getSource = (expected: string) =>
    `import * as lib from "./lib.ts";
${read}export const step = (n: 0 | 1) => {
  if (summarize() !== ${JSON.stringify(expected)}) throw new Error("wrong: " + summarize());
  return n;
};
`;
  const directory = mkdtempSync(join(tmpdir(), "tla-ts-step-engine-"));
  writeFileSync(
    join(directory, "other.ts"),
    "export const shared = 99;\nexport const fromStar = 2;\nexport default 7;\n",
  );
  writeFileSync(
    join(directory, "lib.ts"),
    `import * as self from "./lib.ts";
export * from "./other.ts";
let seen = "none";
try {
  seen = String((self as Record<string, unknown>).late) + String((self as Record<string, unknown>).missing);
} catch (error) {
  seen = (error as Error).name + String((self as Record<string, unknown>).missing);
}
export const shared = 1;
export default function named() {
  return 3;
}
export const early = seen;
export const late = 5;
`,
  );
  afterAll(() => rmSync(directory, { recursive: true, force: true }));
  const fileName = join(directory, "spec.ts");
  const node = spawnSync(
    process.execPath,
    [
      "--input-type=module-typescript",
      "-e",
      `const lib = await import(${JSON.stringify(pathToFileURL(join(directory, "lib.ts")).href)});
${read}console.log(summarize());`,
    ],
    { encoding: "utf8" },
  ).stdout.trim();
  const MODULE_FALLBACKS = [["native: ProgramModuleNode@ProgramCode: a fragment of no state", 1]];
  const SUMMARY =
    "shared=1,fromStar=2,default=f3,missing=undefined,early=ReferenceErrorundefined,late=5,then=undefined";

  it("agrees with Node and JS.tla, declining to compile only the module node", async () => {
    expect(node).toBe(SUMMARY);
    const native = await checkModel(getSource(SUMMARY), "differential", fileName);
    expect(native.status).toBe("success");
    expect(native.fallbacks).toEqual(MODULE_FALLBACKS);
    expect(getCounts(native)).toEqual(
      getCounts(await checkModel(getSource(SUMMARY), "off", fileName)),
    );
  });

  it("stops where JS.tla stops on another result", async () => {
    const native = await checkModel(getSource(`${SUMMARY}!`), "differential", fileName);
    expect(native.message).toContain(`wrong: ${SUMMARY}`);
    expect(native.fallbacks).toEqual(MODULE_FALLBACKS);
    expect(getCounts(native)).toEqual(
      getCounts(await checkModel(getSource(`${SUMMARY}!`), "off", fileName)),
    );
  });
});

describe("binds each kind of declaration's names natively", () => {
  const getSource = (expected: string) =>
    `const summarize = (n: number) => {
  const plain = (first: number, \\u{1D400}: number, é: number) => first + \\u{1D400} * 10 + é * 100;
  const capture = (first: number, \\u{1D400}: number, é: number) => () => first + \\u{1D400} * 10 + é * 100;
  function withDefaults(a: number, b = a + 1) {
    var hoisted = a + b;
    var \\u{1D401} = hoisted * 2;
    return [a, b, hoisted, \\u{1D401}].join(".");
  }
  let block = "";
  for (let index = 0; index < 2; index++) {
    let inner = index + n;
    const twice = inner * 2;
    block += inner + ":" + twice + ";";
  }
  class Box {
    get size() {
      return 1;
    }
    set size(_value: number) {}
    static get "\\u{1F600}"() {
      return 2;
    }
  }
  const size = Object.getOwnPropertyDescriptor(Box.prototype, "size");
  const face = Object.getOwnPropertyDescriptor(Box, "\\u{1F600}");
  return [plain(1, 2, 3), capture(4, 5, 6)(), withDefaults(n + 1), block, size?.get?.name, size?.set?.name, face?.get?.name, face?.get?.name.length].join("|");
};
export const step = (n: 0 | 1) => {
  const summary = summarize(n);
  if (n === 1 && summary !== ${JSON.stringify(expected)}) throw new Error("wrong: " + encodeURIComponent(summary));
  return summary;
};
`;
  const node = spawnSync(
    process.execPath,
    ["--input-type=module-typescript", "-e", `${getSource("")}console.log(summarize(1));`],
    { encoding: "utf8" },
  ).stdout.trim();
  const SUMMARY = "321|654|2.3.5.10|1:2;2:4;|get size|set size|get \u{1F600}|6";

  it("agrees with Node and JS.tla without falling back", async () => {
    expect(node).toBe(SUMMARY);
    const native = await checkModel(getSource(SUMMARY), "differential");
    expect(native.status).toBe("success");
    expect(native.fallbacks).toEqual([]);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(SUMMARY), "off")));
  });

  it("stops where JS.tla stops on another result", async () => {
    const native = await checkModel(getSource(`${SUMMARY}!`), "differential");
    expect(native.message).toContain(`wrong: ${encodeURIComponent(SUMMARY)}`);
    expect(native.fallbacks).toEqual([]);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(`${SUMMARY}!`), "off")));
  });
});

describe("inlines a function's program code natively", () => {
  const getSource = (expected: string) =>
    `const summarize = (n: number) => {
  const out: string[] = [];
  outer: for (let i = 0; i < 3; i++) {
    inner: for (let j = 0; j < 3; j++) {
      if (j === 1 + n) continue outer;
      if (i === 2) break outer;
      {
        if (j === 0) {
          out.push("b" + i);
          continue inner;
        }
      }
      out.push("c" + i + j);
    }
  }
  const pick = (k: number) => {
    if (k > 1) {
      if (k > 2) return "big";
      return "mid";
    }
    switch (k) {
      case 0:
        return "zero";
      default:
        break;
    }
    return "one";
  };
  out.push(pick(0), pick(1), pick(2), pick(3));
  const guarded = (k: number) => {
    try {
      try {
        if (k) throw new Error("t" + k);
        return "ok";
      } finally {
        out.push("f" + k);
      }
    } catch (error) {
      return (error as Error).message;
    }
  };
  out.push(guarded(0), guarded(1));
  const overriding = (k: number) => {
    try {
      if (k >= 0) throw new Error("lost");
    } finally {
      out.push("g" + k);
    }
    return "kept";
  };
  try {
    out.push(overriding(n));
  } catch (error) {
    out.push((error as Error).message);
  }
  block: {
    if (n >= 0) break block;
    out.push("never");
  }
  const readEarly = () => {
    const get = () => value;
    let name = "none";
    try {
      get();
    } catch (error) {
      name = (error as Error).name;
    }
    const value = n + 1;
    return name + get();
  };
  out.push(readEarly());
  return out.join(",");
};
export const step = (n: 0 | 1) => {
  const summary = summarize(n);
  if (n === 1 && summary !== ${JSON.stringify(expected)}) throw new Error("wrong: " + summary);
  return summary.length;
};
`;
  const node = spawnSync(
    process.execPath,
    ["--input-type=module-typescript", "-e", `${getSource("")}console.log(summarize(1));`],
    { encoding: "utf8" },
  ).stdout.trim();
  const SUMMARY = "b0,c01,b1,c11,zero,one,mid,big,f0,f1,ok,t1,g1,lost,ReferenceError2";

  it("agrees with Node and JS.tla across abrupt completions and TDZ", async () => {
    expect(node).toBe(SUMMARY);
    const native = await checkModel(getSource(SUMMARY), "differential");
    expect(native.status).toBe("success");
    expect(getNativeFallbacks(native)).toEqual([]);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(SUMMARY), "off")));
  });

  it("stops where JS.tla stops on another result", async () => {
    const native = await checkModel(getSource(`${SUMMARY}!`), "differential");
    expect(native.message).toContain(`wrong: ${SUMMARY}`);
    expect(getNativeFallbacks(native)).toEqual([]);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(`${SUMMARY}!`), "off")));
  });
});

describe("runs a generator's body natively", () => {
  const shapes = `const advance = (iterator: Iterator<unknown, unknown, unknown>, value?: unknown) => {
  const result = iterator.next(value);
  return [result.value, result.done];
};
const fails = (run: () => unknown) => {
  try {
    return run();
  } catch (error) {
    return error instanceof TypeError ? "TypeError" : String(error);
  }
};
function* add(first: number): Generator<number, number, number> {
  const second = yield first;
  if (second > 1) {
    const third = yield second * 10;
    return first + second + third;
  } else yield -1;
  return first;
}
function* wrap(first: number): Generator<unknown, unknown, number> {
  const inner = yield* add(first);
  const both = { inner, next: yield inner + 100 };
  return both;
}
const single = (value: string) => {
  let isDone = false;
  return {
    [Symbol.iterator]: () => ({
      next: (sent: unknown) => {
        if (isDone) return { value: sent, done: true };
        isDone = true;
        return { value, done: false };
      },
    }),
  };
};
function* chain(value: string): Generator<unknown, string, never> {
  const left: string = yield* single(value);
  const right: string = yield* single(value + left);
  return left + right;
}
function* join(): Generator<string, string, string> {
  const left = yield "first";
  const right = yield "second";
  return left + right;
}
function* fail(): Generator<string, void, unknown> {
  yield "before";
  throw new Error("broken");
}
function* badDelegate(): Generator<unknown, void, unknown> {
  yield* { [Symbol.iterator]: () => ({ next: (): any => 1 }) };
}
function* badOperand(): Generator<unknown, void, unknown> {
  const operand: any = 1;
  yield* operand;
}
const poke = (iterator: Iterator<unknown>) => {
  iterator.next();
};
const ready = { value: "ready", done: false };
const fixed = { [Symbol.iterator]: () => fixed, next: () => ready };
function* hold(first: number): Generator<unknown, number, unknown> {
  if (first > 0) {
    const kept = first + 1;
    yield* fixed;
    return kept;
  }
  return first;
}
const self: { iterator?: Iterator<unknown> } = {};
function* reenter(): Generator<unknown, void, unknown> {
  yield fails(() => self.iterator?.next());
}
function* over(next: () => any): Generator<any, unknown, unknown> {
  const inner = yield* { [Symbol.iterator]: () => ({ next }) };
  return [inner];
}
const broken = (name: string) => {
  throw new Error(name);
};
function* yieldBroken(): Generator<unknown, void, unknown> {
  yield broken("operand");
}
function* nest(depth: number): Generator<unknown, unknown, unknown> {
  if (depth === 0) return yield "deep";
  const inner = yield* nest(depth - 1);
  return [depth, inner];
}
const written: unknown[] = [];
function* pairs(most: number) {
  for (let i = 0; i < most; i++) {
    const [_sent = yield i] = [];
  }
}
function* loops(most: number): Generator<unknown, string, number> {
  let sum = 0;
  try {
    outer: for (let row = 0; row < most; row++) {
      for (const column of [1, 2, 3]) {
        const sent = yield [row, column];
        if (sent === 1) continue outer;
        if (sent === 2) break outer;
        if (sent === 3) return "returned";
        sum += column;
      }
    }
    while (sum < 9) sum += yield sum;
    do yield "last"; while (sum < 0);
  } catch (error) {
    yield "caught " + error;
  }
  return "sum" + sum;
}
function* write(): Generator<number, number, unknown> {
  const made = { list: [0] };
  written.push(made);
  made.list = [...pairs(2)];
  written.push({ after: made.list.length });
  yield written.length;
  written.push(made.list);
  return [...pairs(3)].length;
}
const make = () => {
  const iterator = add(1);
  const first = advance(iterator);
  const padding = [1, 2, 3].map((value) => ({ value }));
  return { iterator, first, padding };
};
`;
  const run = (body: string) => {
    const node: unknown = runInNewContext(stripTypeScriptTypes(`${shapes}\n(() => {${body}})();`));
    const getSource = (expected: string) => `${shapes}const getOutcome = () => {${body}};
let count = 0;
export const step = (n: 0 | 1) => {
  const outcome = getOutcome();
  if (outcome !== ${JSON.stringify(expected)}) throw new Error("wrong: " + outcome);
  count = (count + n) % 2;
  return count;
};
`;
    return { node: String(node), getSource };
  };
  const checkNative = async (body: string, expected: string) => {
    const spec = run(body);
    expect(spec.node).toBe(expected);
    const native = await checkModel(spec.getSource(spec.node), "differential");
    expect(native.message).toBeUndefined();
    expect(native.status).toBe("success");
    expect(getCounts(native)).toEqual(
      getCounts(await checkModel(spec.getSource(spec.node), "off")),
    );
    const wrong = await checkModel(spec.getSource(`${spec.node}!`), "differential");
    expect(wrong.message).toContain("wrong: ");
    return native;
  };
  const getGeneratorCrossings = (result: EngineResult) =>
    result.crossings.filter((entry) => entry[0].startsWith("Generator"));

  it("keeps what a yield's function declared until the yield resumes", async () => {
    const native = await checkNative(
      "const { iterator, first } = make(); return JSON.stringify([first, advance(iterator, 2), advance(iterator, 3), advance(iterator), advance(add(1), 0)]);",
      "[[1,false],[20,false],[6,true],[null,true],[1,false]]",
    );
    expect(getNativeFallbacks(native)).toEqual([]);
    expect(getGeneratorCrossings(native)).toEqual([]);
  });

  it("resumes two declarations whose steps share one operator", async () => {
    const native = await checkNative(
      'const iterator = join(); return JSON.stringify([advance(iterator), advance(iterator, "a"), advance(iterator, "b"), advance(iterator)]);',
      '[["first",false],["second",false],["ab",true],[null,true]]',
    );
    expect(getNativeFallbacks(native)).toEqual([]);
    expect(getGeneratorCrossings(native)).toEqual([]);
  });

  it("resumes nested yields innermost first", async () => {
    const native = await checkNative(
      "const iterator = wrap(1); return JSON.stringify([advance(iterator), advance(iterator, 2), advance(iterator, 3), advance(iterator, 4), advance(iterator)]);",
      '[[1,false],[20,false],[106,false],[{"inner":6,"next":4},true],[null,true]]',
    );
    expect(getNativeFallbacks(native)).toEqual([]);
    expect(getGeneratorCrossings(native)).toEqual([]);
  });

  it("delegates to an iterator that yields once", async () => {
    const native = await checkNative(
      'const iterator = chain("a"); return JSON.stringify([advance(iterator), advance(iterator, "b"), advance(iterator, "c"), advance(iterator)]);',
      '[["a",false],["ab",false],["bc",true],[null,true]]',
    );
    expect(getNativeFallbacks(native)).toEqual([]);
    expect(getGeneratorCrossings(native)).toEqual([]);
  });

  it("keeps a block's variables where nothing is allocated before the caller returns", async () => {
    const native = await checkNative(
      `ready.done = false;
const iterator = hold(4);
poke(iterator);
const others = [1, 2].map((value) => advance(add(value))[0]);
ready.done = true;
return JSON.stringify([others, advance(iterator)]);`,
      "[[1,2],[5,true]]",
    );
    expect(getNativeFallbacks(native)).toEqual([]);
    expect(getGeneratorCrossings(native)).toEqual([]);
  });

  it("completes a generator whose body throws", async () => {
    const native = await checkNative(
      "const iterator = fail(); return JSON.stringify([advance(iterator), fails(() => advance(iterator)), advance(iterator), fails(() => advance(badDelegate())), fails(() => advance(badOperand()))]);",
      '[["before",false],"Error: broken",[null,true],"TypeError","TypeError"]',
    );
    expect(getNativeFallbacks(native)).toEqual([]);
    expect(getGeneratorCrossings(native)).toEqual([]);
  });

  it("ends a delegation as the inner iterator's result says", async () => {
    const native = await checkNative(
      `const run = (next: () => any) => fails(() => advance(over(next)));
return JSON.stringify([
  run(() => ({ done: true, value: 7 })),
  run(() => ({ done: 1, value: 8 })),
  run(() => broken("next")),
  run(() => 1),
  run(() => ({ get done() { return broken("done"); } })),
  run(() => ({ done: true, get value() { return broken("inner value"); } })),
  run(() => ({ done: 0, get value() { return broken("outer value"); } })),
  run(() => ({})),
  fails(() => advance(yieldBroken())),
]);`,
      '[[[7],true],[[8],true],"Error: next","TypeError","Error: done","Error: inner value","Error: outer value",[null,null],"Error: operand"]',
    );
    expect(getNativeFallbacks(native)).toEqual([]);
    expect(getGeneratorCrossings(native)).toEqual([]);
  });

  it("delegates through three generators", async () => {
    const native = await checkNative(
      'const iterator = nest(2); return JSON.stringify([advance(iterator), advance(iterator, "sent"), advance(iterator)]);',
      '[["deep",false],[[2,[1,"sent"]],true],[null,true]]',
    );
    expect(getNativeFallbacks(native)).toEqual([]);
    expect(getGeneratorCrossings(native)).toEqual([]);
  });

  it("keeps a body's writes once where JS.tla runs a generator inside it", async () => {
    const native = await checkNative(
      `written.length = 0;
const iterator = write();
return JSON.stringify([advance(iterator), JSON.stringify(written), advance(iterator), written]);`,
      '[[2,false],"[{\\"list\\":[0,1]},{\\"after\\":2}]",[3,true],[{"list":[0,1]},{"after":2},[0,1]]]',
    );
    expect(getGeneratorCrossings(native).length).toBeGreaterThan(0);
  });

  it("resumes a yield inside loops", async () => {
    const native = await checkNative(
      `const texts = [[0, 0, 0, 1, 0, 2, 5, 5], [0, 0, 1, 0, 3], [0, 2, 9]].map((sent) => {
  const iterator = loops(3);
  return sent.map((value) => advance(iterator, value));
});
return JSON.stringify(texts);`,
      '[[[[0,1],false],[[0,2],false],[[0,3],false],[[1,1],false],[[1,2],false],[4,false],["last",false],["sum9",true]],[[[0,1],false],[[0,2],false],[[1,1],false],[[1,2],false],["returned",true]],[[[0,1],false],[0,false],["last",false]]]',
    );
    expect(getNativeFallbacks(native)).toEqual([]);
    expect(getGeneratorCrossings(native)).toEqual([]);
    const thrown = await checkNative(
      'const iterator = loops(2); advance(iterator); return JSON.stringify([iterator.throw("stop"), advance(iterator)]);',
      '[{"value":"caught stop","done":false},["sum0",true]]',
    );
    expect(getNativeFallbacks(thrown)).toEqual([]);
  });

  it("runs a body again from its start where the program exits after a write", async () => {
    const source = `let count = 0;
const log: { count: number }[] = [];
function* exits(n: number): Generator<number, void, unknown> {
  count = (count + 1) % 3;
  log.push({ count });
  if (n === 2) process.exit();
  yield count;
  log.length = 0;
}
export const step = (n: 0 | 1 | 2) => {
  const iterator = exits(n);
  const first = iterator.next().value;
  if (n === 1) iterator.next();
  return [first, log.length];
};
export const isBounded = () => log.length < 3;
`;
    const native = await checkModel(source, "differential");
    expect(
      getNativeFallbacks(native).some((entry) => entry[0] === "native: a program that exits"),
    ).toBe(true);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(source, "off")));
    expect(getCounts(await checkModel(source, "on"))).toEqual(getCounts(native));
  });

  it("leaves a running generator, a return, a throw and another receiver to JS.tla", async () => {
    const native = await checkNative(
      `const running = reenter();
self.iterator = running;
const returned = wrap(1);
const thrown = add(1);
const ended = [chain("a"), chain("b")];
const other = { next: running.next };
return JSON.stringify([
  advance(running), advance(returned), returned.return(5), advance(returned),
  advance(thrown), fails(() => thrown.throw(new Error("sent"))), advance(thrown),
  ended.map((iterator) => advance(iterator)), ended[0].return("end"), fails(() => ended[1].throw(new Error("lost"))),
  fails(() => other.next()),
]);`,
      '[["TypeError",false],[1,false],{"value":5,"done":true},[null,true],[1,false],"Error: sent",[null,true],[["a",false],["b",false]],{"value":"end","done":true},"TypeError","TypeError"]',
    );
    expect(getGeneratorCrossings(native).length).toBeGreaterThan(0);
  });

  it("leaves a script's generators to JS.tla, since a script never saves one", async () => {
    const getSource = (expected: string) => `
      function* add(first) {
        const second = yield first;
        const third = yield first + second;
        return first + second + third;
      }
      const iterator = add(1);
      const seen = JSON.stringify([iterator.next(), iterator.next(2), iterator.next(3)]);
      if (seen !== '${expected}') throw new Error("wrong: " + seen);
    `;
    const expected = '[{"value":1,"done":false},{"value":3,"done":false},{"value":6,"done":true}]';
    expect(() => runInNewContext(getSource(expected))).not.toThrow();
    const native = await checkTest262Script(getSource(expected), "differential");
    expect(native.message).toBeUndefined();
    expect(native.status).toBe("success");
    expect(getGeneratorCrossings(native)).not.toEqual([]);
    expect((await checkTest262Script(getSource("[]"), "differential")).message).toContain(
      "the script threw an exception",
    );
  });

  it("resumes a generator that a former state keeps", async () => {
    const source = `${shapes}let iterator: Iterator<unknown, unknown, number> = wrap(1);
let seen = "";
export const step = (n: 0 | 2) => {
  if (seen.length > 30) return seen;
  seen += JSON.stringify(advance(iterator, n));
  return seen;
};
export const isShort = () => !seen.includes('"next":2');
`;
    const native = await checkModel(source, "differential");
    expect(getNativeFallbacks(native)).toEqual([]);
    expect(getGeneratorCrossings(native)).toEqual([]);
    expect(native.distinct).toBeGreaterThan(5);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(source, "off")));
    expect(getCounts(await checkModel(source, "on"))).toEqual(getCounts(native));
  });
});

const getAsyncChain = (depth: number, body: string) =>
  `let total = 0;
const layer0 = async (n: number) => {
  ${body}
  return n;
};
${Array.from(
  { length: depth },
  (_value, index) =>
    `const layer${index + 1} = async (n: number) => (await layer${index}(n)) + 1;\n`,
).join("")}export const run = async (n: 1 | 2) => {
  total = await layer${depth}(n);
};
export const isSmall = () => total < 100;
`;

const getWork = (result: EngineResult) =>
  [...result.entries, ...result.crossings, ...result.fallbacks].reduce(
    (total, entry) => total + entry[1],
    0,
  );

describe("runs an async function that awaits once", () => {
  it.each(["await null;", "if (n === 2) await null;"])(
    "adds the same work for each layer of async calls above `%s`",
    async (body) => {
      const work: number[] = [];
      for (const depth of [1, 3, 5]) {
        const native = await checkModel(getAsyncChain(depth, body), "on");
        expect(native.status).toBe("success");
        expect(native.fallbacks.map((entry) => entry[0])).not.toContain("native: a suspension");
        work.push(getWork(native));
      }
      expect(work[2] - work[1]).toBe(work[1] - work[0]);
    },
  );

  it("still runs an async function that never awaits natively", async () => {
    const source = `let total = 0;
const add = async (n: number) => (total + n) % 5;
export const run = (n: 1 | 2) => {
  add(n).then((sum) => { total = sum; });
};
`;
    const native = await checkModel(source, "differential");
    expect(getNativeFallbacks(native)).toEqual([]);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(source, "off")));
  });
});

describe("runs a loop that never awaits in an async function", () => {
  const getSource = (loop: string) => `let total = 0;
const add = (value: number) => (value + 1) % 7;
export const run = async () => {
  await null;
  let sum = 0;
  ${loop}
  total = sum;
};
export const isSmall = () => total < 7;
`;

  it.each([
    ["while", (turns: number) => `let left = ${turns};\n  while (left-- > 0) sum = add(sum);`],
    ["for", (turns: number) => `for (let index = 0; index < ${turns}; index++) sum = add(sum);`],
    ["for-of", (turns: number) => `for (const _ of Array(${turns})) sum = add(sum);`],
  ])("adds no work for each turn of a %s loop", async (_kind, getLoop) => {
    const work: number[] = [];
    for (const turns of [8, 15, 22]) {
      const native = await checkModel(getSource(getLoop(turns)), "on");
      expect(native.status).toBe("success");
      work.push(getWork(native));
    }
    expect(new Set(work).size).toBe(1);
  });

  it("starts no for await loop natively", async () => {
    const source = getSource("for await (const step of [1, 2]) sum = add(sum + step);");
    const native = await checkModel(source, "on");
    expect(native.status).toBe("success");
    expect(native.fallbacks.map((entry) => entry[0])).not.toContain("native: a suspension");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(source, "off")));
  });

  it("goes on in JS.tla where native code gives up a loop that its caller's native code waits for", async () => {
    const program = `const collect = () => {
  const reads: (() => string)[] = [];
  const keys = ["x", "y"];
  const start = async () => {
    for (let index = 0; index < keys.length; index++) {
      const key = keys[index];
      function read() { return key; }
      reads.push(read);
    }
    await null;
  };
  void start();
  const after = { count: 1 };
  return reads.map((read) => read()).join() + after.count;
};`;
    expect(runInNewContext(`${stripTypeScriptTypes(program)}collect()`)).toBe("x,y1");
    const source = `let text = "";
${program}
export const run = () => {
  text = collect();
};
export const isRight = () => text === "" || text === "x,y1";
`;
    const native = await checkModel(source, "on");
    expect(native.status).toBe("success");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(source, "off")));
  });

  it("stops at a loop that never ends, as JS.tla does", async () => {
    const source = getSource("for (;;) sum = add(sum) * 0;");
    const native = await checkModel(source, "on");
    const tla = await checkModel(source, "off");
    expect(native.status).not.toBe("success");
    expect([native.status, native.message, native.trace]).toEqual([
      tla.status,
      tla.message,
      tla.trace,
    ]);
  });
});

describe("runs async code in Node's order", () => {
  const getSource = (program: string, expected: string) => `let log: string[] = [];
let isOdd = false;
const note = (text: string) => { log.push(text); };
const tick = async (value: number) => { await null; return value; };
${program}
export const run = async () => {
  isOdd = !isOdd;
  log = [];
  await main();
};
export const isNodeOrder = () => ["", ${JSON.stringify(expected)}].includes(log.join(" "));
`;

  const runInNode = (program: string) =>
    spawnSync(
      process.execPath,
      [
        "--input-type=module-typescript",
        "-e",
        `${getSource(program, "")}await run(); console.log(log.join(" "));`,
      ],
      { encoding: "utf8" },
    ).stdout.trim();

  it.each([
    [
      "runs the effects before an await once at each depth",
      `let calls = 0;
const down = async (n: number): Promise<number> => {
  calls += 1;
  note("b" + n);
  if (n > 0) await down(n - 1);
  else await null;
  note("a" + n);
  return calls;
};
const main = async () => { calls = 0; note(String(await down(4))); };`,
      "b4 b3 b2 b1 b0 a0 a1 a2 a3 a4 5",
    ],
    [
      "rejects at each depth through try, catch and finally",
      `const down = async (depth: number, thrower: number): Promise<number> => {
  try {
    if (depth === thrower) throw new Error("at" + depth);
    return depth === 2 ? await tick(depth) : await down(depth + 1, thrower);
  } catch (error) {
    note("c" + depth);
    if (depth === 1) return 9;
    throw error;
  } finally {
    await null;
    note("f" + depth);
  }
};
const main = async () => {
  for (const thrower of [0, 1, 2, 3]) {
    try {
      note("=" + (await down(0, thrower)));
    } catch (error) {
      note((error as Error).message);
    }
  }
};`,
      "c0 f0 at0 c1 f1 f0 =9 c2 f2 c1 f1 f0 =9 f2 f1 f0 =2",
    ],
    [
      "resumes pending calls in microtask order",
      `const first = async () => { note("x1"); await null; note("x2"); return Promise.resolve(0); };
const second = async () => { note("y1"); await first(); note("y2"); };
const main = async () => {
  const pending = [first(), second()];
  let chain = Promise.resolve();
  for (const index of [1, 2, 3, 4, 5]) chain = chain.then(() => note("m" + index));
  note("sync");
  await pending[0];
  note("px");
  await pending[1];
  note("qy");
};`,
      "x1 y1 x1 sync x2 x2 m1 m2 m3 px y2 m4 qy m5",
    ],
    [
      "keeps this and super across an await",
      `class Base {
  kept = 1;
  #hidden = 7;
  read = async () => { await null; return this.kept + this.#hidden; };
  async add(n: number) { this.kept += 1; await null; this.kept += n; return this.kept; }
}
class Derived extends Base {
  override async add(n: number) {
    const sum = await super.add(n);
    const later = async () => (await super.add(1)) + this.kept;
    return sum + (await later());
  }
}
const main = async () => {
  const base = new Base();
  const derived = new Derived();
  note(String(await base.add(2)));
  note(String(await derived.add(2)));
  note(String(await derived.read()));
  try {
    await base.add.call(undefined as never, 1);
  } catch (error) {
    note((error as Error).name);
  }
};`,
      "4 16 13 TypeError",
    ],
    [
      "awaits thenables, a throwing then getter and values",
      `const main = async () => {
  note(String(await 5));
  note(await ({ then: (resolve: (value: string) => void) => { note("then"); resolve("one"); resolve("two"); } } as never));
  try {
    await { get then() { note("get"); throw new Error("no then"); } };
  } catch (error) {
    note((error as Error).message);
  }
};`,
      "5 then one get no then",
    ],
    [
      "delegates between async generators and closes them",
      `async function* inner(n: number) {
  try {
    note("got" + (yield n));
    yield* [n + 1, n + 2];
  } finally {
    await null;
    note("closed" + n);
  }
}
async function* outer() {
  yield* inner(1);
  yield await tick(9);
}
const main = async () => {
  const values = outer();
  await values.next();
  note(JSON.stringify(await Promise.all([values.next("s" as never), values.next(), values.next()])));
  for await (const value of outer()) {
    note("v" + value);
    if (value === 2) break;
  }
};`,
      'gots closed1 [{"value":2,"done":false},{"value":3,"done":false},{"value":9,"done":false}] v1 gotundefined v2 closed1',
    ],
    [
      "settles Promise.all, allSettled, any and race",
      `const fail = async (text: string) => { await null; throw new Error(text); };
const main = async () => {
  try { await Promise.all([tick(1), fail("a"), fail("b")]); } catch (error) { note((error as Error).message); }
  note((await Promise.allSettled([tick(1), fail("s"), 3])).map((entry) => entry.status).join());
  try { await Promise.any([fail("p"), fail("q")]); } catch (error) { note(String((error as AggregateError).errors.length)); }
  note(String(await Promise.race([tick(1), 2, tick(3)])));
};`,
      "a fulfilled,rejected,fulfilled 2 2",
    ],
    [
      "leaves loops that never await by break, continue, return and throw",
      `const find = async (limit: number) => {
  await null;
  for (const index of [0, 1, 2, 3]) {
    if (index === limit) return "r" + index;
    if (index === 2) throw new Error("t" + index);
  }
  return "none";
};
const main = async () => {
  const reads: (() => number)[] = [];
  outer: for (let turn = 0; turn < 3; turn++) {
    await tick(turn);
    for (let index = 0; index < 4; index++) {
      if (index === 1) continue;
      if (index === 3) break;
      if (turn === 1) continue outer;
      reads.push(() => turn * 10 + index);
      tick(index).then((value) => note("p" + value));
    }
    note("o" + turn);
  }
  note(reads.map((read) => read()).join());
  for (const key in { a: 1, b: 2 }) note(key);
  let left = 3;
  do { left -= 1; } while (left > 0);
  note(String(left));
  for (const limit of [1, 3]) {
    try { note(await find(limit)); } catch (error) { note((error as Error).message); }
  }
};`,
      "o0 p0 p2 o2 0,2,20,22 a b 0 p0 p2 r1 t2",
    ],
    [
      "runs jobs in the order that they were queued",
      `const main = () => {
  queueMicrotask(() => note("q1"));
  Promise.reject(1).catch((reason) => note("c" + reason));
  Promise.resolve(2)
    .then((value) => { note("t" + value); queueMicrotask(() => note("q2")); return Promise.resolve(3); })
    .then((value) => note("t" + value));
  new Promise<number>((resolve) => resolve({ then: (done: (value: number) => void) => { note("then"); done(4); throw new Error("late"); } } as never))
    .then((value) => note("t" + value));
  new Promise((resolve) => resolve({ then: () => { throw new Error("no"); } })).catch((error) => note(error.message));
  new Promise(() => { throw new Error("ex"); }).then(() => note("never"), (error) => note(error.message)).finally(() => note("fin"));
  let settle = (_value: number) => {};
  const pending = new Promise<number>((resolve) => { settle = resolve; });
  pending.then((value) => note("p" + value));
  pending.then((value) => note("r" + value));
  settle(5);
  settle(6);
  note("sync");
  return [1, 2, 3, 4, 5, 6].reduce((chain, turn) => chain.then(() => note("m" + turn)), Promise.resolve());
};`,
      "sync q1 c1 t2 then ex p5 r5 m1 q2 t4 no fin m2 m3 t3 m4 m5 m6",
    ],
    [
      "chains a subclass's promises through its constructor",
      `class Counted<T> extends Promise<T> {
  static made = 0;
  constructor(executor: (resolve: (value: T) => void, reject: (reason: unknown) => void) => void) {
    super(executor);
    Counted.made += 1;
  }
}
const attempt = async (call: () => unknown) => {
  try { note(String(await call())); } catch (error) { note(error instanceof TypeError ? "TypeError" : (error as Error).message); }
};
const main = async () => {
  Counted.made = 0;
  const chained = Counted.resolve(1).then((value) => value + 1);
  note(String(chained instanceof Counted) + (await chained) + Counted.made);
  const moved = Promise.resolve(6);
  moved.constructor = Counted;
  await Promise.resolve().then(() => {
    note(String(Promise.resolve(moved) === moved) + String(moved.then(() => 1) instanceof Counted));
  });
  await attempt(() => Promise.resolve.call(Counted, 7).constructor.name);
};`,
      "true23 falsetrue Counted",
    ],
    [
      "rejects a promise that resolves to itself and calls on no promise",
      `const attempt = async (call: () => unknown) => {
  try { note(String(await call())); } catch (error) { note(error instanceof TypeError ? "TypeError" : (error as Error).message); }
};
const main = async () => {
  let settle = (_value: unknown) => {};
  const itself = new Promise((resolve) => { settle = resolve; });
  settle(itself);
  await attempt(() => itself);
  await attempt(() => Promise.prototype.catch.call({ then: 1 } as never, () => {}));
  await attempt(() => Promise.prototype.catch.call({ then: (first: unknown, second: unknown) => typeof first + typeof second } as never, () => {}));
  await attempt(() => Promise.prototype.then.call({} as never));
  await attempt(() => new Promise(1 as never));
  await attempt(() => (Promise as never as () => void)());
  await attempt(() => Promise.resolve.call(1 as never, 7));
};`,
      "TypeError TypeError undefinedfunction TypeError TypeError TypeError TypeError",
    ],
    [
      "reads a promise's constructor and then getters",
      `const attempt = async (call: () => unknown) => {
  try { note(String(await call())); } catch (error) { note(error instanceof TypeError ? "TypeError" : (error as Error).message); }
};
const main = async () => {
  const guarded = Promise.resolve(5);
  Object.defineProperty(guarded, "constructor", { get: () => { throw new Error("constructor"); } });
  await attempt(() => Promise.resolve(guarded));
  await attempt(() => guarded.then(() => 1));
  await attempt(() => new Promise((resolve) => resolve({ get then() { throw new Error("getter"); } })));
};`,
      "constructor constructor getter",
    ],
    [
      "resumes an await in its place among other jobs",
      `const first = async () => {
  note("a1");
  await null;
  note("a2");
  await Promise.resolve();
  note("a3");
  return Promise.resolve("left");
};
const count = async () => {
  for (const turn of [1, 2, 3, 4, 5, 6, 7, 8]) queueMicrotask(() => note("m" + turn));
};
const main = async () => {
  const pending = first();
  count();
  note("sync");
  await Promise.resolve().then(() => count());
  const text = await pending;
  note(text);
  const chain = Promise.resolve();
  chain.then(() => note("c1")).then(() => note("c2")).then(() => note("c3"));
  await chain;
  note("d1");
  const inner = await tick(1);
  note("d" + inner);
};`,
      "a1 sync a2 m1 m2 m3 m4 m5 m6 m7 m8 a3 m1 m2 m3 m4 m5 m6 m7 m8 left c1 d1 c2 c3 d1",
    ],
    [
      "settles an async function that returns, throws and catches",
      `const early = async (isEarly: boolean) => {
  if (isEarly) throw new Error("early");
  await null;
  throw new Error("late");
};
const guard = async (isEarly: boolean) => {
  try {
    await early(isEarly);
    note("never");
  } catch (error) {
    note((error as Error).message);
    return isEarly;
  } finally {
    note("end");
  }
  return 1;
};
const returnsAwait = async () => {
  try {
    return await early(false);
  } catch {
    return "inner";
  }
};
const returnsCall = async () => {
  try {
    return early(false);
  } catch {
    return "inner";
  }
};
const awaitsTwice = async () => {
  try {
    const one = await tick(1);
    const two = await tick(2);
    throw new Error("sum" + (one + two));
  } catch (error) {
    note((error as Error).message);
  }
  const three = await tick(3);
  return three;
};
const main = async () => {
  const kept = await guard(true);
  note(String(kept));
  const late = await guard(false);
  note(String(late));
  const inner = await returnsAwait();
  note(String(inner));
  try {
    await returnsCall();
  } catch (error) {
    note("outer " + (error as Error).message);
  }
  try {
    await Promise.reject("text");
  } catch (error) {
    note(String(error));
  }
  const nothing = await (async () => {})();
  note(typeof nothing);
  const three = await awaitsTwice();
  note(String(three));
};`,
      "early end true late end false inner outer late text undefined sum3 3",
    ],
    [
      "awaits a promise with its own constructor, and thenables",
      `const main = async () => {
  const guarded = Promise.resolve(5);
  Object.defineProperty(guarded, "constructor", { get: () => { throw new Error("constructor"); } });
  try {
    await guarded;
  } catch (error) {
    note((error as Error).message);
  }
  const moved = Promise.resolve(6);
  moved.constructor = Object;
  const six = await moved;
  note(String(six));
  const refused = { then: (_resolve: unknown, reject: (reason: string) => void) => { note("then"); reject("refused"); } };
  try {
    await refused;
  } catch (error) {
    note(String(error));
  }
  const nested = { then: (resolve: (value: unknown) => void) => { resolve(tick(7)); } };
  const seven = await nested;
  note(String(seven));
};`,
      "constructor 6 then refused 7",
    ],
    [
      "awaits in each kind of loop",
      `const letters = (name: string) => ({
  [Symbol.iterator]: () => {
    let index = 0;
    return {
      next: () => { index += 1; return { value: name + index, done: index > 3 }; },
      return: () => { note("closed" + name); return {}; },
    };
  },
});
const main = async () => {
  const reads: (() => number)[] = [];
  outer: for (let turn = 0; turn < 4; turn++) {
    reads.push(() => turn);
    for (const letter of letters("x")) {
      await null;
      if (turn === 1) continue outer;
      if (turn === 3) break outer;
      note(turn + letter);
      if (letter === "x2") break;
    }
    await tick(turn);
    note("t" + turn);
  }
  note(reads.map((read) => read()).join());
  let left = 3;
  while (left > 0) {
    left -= 1;
    if (left === 1) continue;
    const seen = await tick(left);
    note("w" + seen);
  }
  do {
    await null;
    left += 1;
  } while (left < 2);
  note("l" + left);
  for (const key in { a: 1, b: 2 }) {
    await null;
    note(key);
  }
};`,
      "0x1 0x2 closedx t0 closedx 2x1 2x2 closedx t2 closedx 0,1,2,3 w2 w0 l2 a b",
    ],
    [
      "leaves loops that await by return, break and throw",
      `const closing = (name: string) => ({
  [Symbol.iterator]: () => ({
    next: () => ({ value: name, done: false }),
    return: () => { note("closed" + name); return {}; },
  }),
});
const find = async (most: number) => {
  for (const name of closing("f")) {
    for (let index = 0; ; index++) {
      const seen = await tick(index);
      if (seen === most) return name + seen;
      if (seen === 2) throw new Error("past" + seen);
    }
  }
};
const drain = async () => {
  for (const name of closing("d")) {
    try {
      await Promise.reject(new Error("one" + name));
    } catch (error) {
      note((error as Error).message);
      break;
    }
  }
  for (const name of closing("e")) await Promise.reject(new Error("two" + name));
};
const main = async () => {
  const other = tick(0).then(() => note("m1")).then(() => note("m2")).then(() => note("m3"));
  const found = await find(1);
  note(String(found));
  try {
    await find(9);
  } catch (error) {
    note((error as Error).message);
  }
  try {
    await drain();
  } catch (error) {
    note((error as Error).message);
  }
  await other;
};`,
      "m1 m2 m3 closedf f1 closedf past2 oned closedd closede twoe",
    ],
    [
      "keeps arguments, operands and references across an await",
      `const counter = {
  total: 1,
  add(...values: number[]) { this.total += values.length; return values.join("") + this.total; },
};
let held = 1;
const main = async () => {
  counter.total = 1;
  held = 1;
  note(counter.add(1, await tick(2), ...[3, await tick(4)], ...(await Promise.all([tick(5), tick(6)]))));
  note(String((await tick(1)) + (await tick(2)) * (await tick(3))));
  const raise = async () => { held = 10; return 5; };
  held += await raise();
  note("h" + held);
  held = await tick(3);
  note(\`t\${await tick(7)}\${held}\`);
  const made = { left: await tick(8), list: [0, await tick(9), ...(await Promise.resolve([1, 2]))], held };
  note(JSON.stringify(made));
  made.left = await tick(4);
  made.list[await tick(0)] = await tick(5);
  note([made.left, made.list[0]].join());
  note(String((await tick(0)) || (await tick(6))));
  const { left, ...rest } = await Promise.resolve(made);
  note(left + Object.keys(rest).join());
};`,
      '1234567 7 h6 t73 {"left":8,"list":[0,9,1,2],"held":3} 4,5 6 4list,held',
    ],
    [
      "awaits in a finally block after each kind of exit",
      `const end = async (kind: string) => {
  try {
    await null;
    if (kind === "return") return "value";
    if (kind === "throw") throw new Error("thrown");
  } finally {
    note("f" + kind);
    await tick(1);
    note("g" + kind);
    if (kind === "override") return "overridden";
  }
  return "end";
};
const loops = async () => {
  outer: for (const row of [0, 1, 2]) {
    for (const column of [0, 1]) {
      try {
        await null;
        if (row === 0) continue outer;
        if (row === 2) break outer;
        note("in" + row + column);
      } finally {
        await tick(row);
        note("out" + row + column);
      }
    }
  }
};
const replaced = async () => {
  try {
    throw new Error("first");
  } finally {
    await Promise.reject(new Error("second"));
  }
};
const main = async () => {
  for (const kind of ["return", "throw", "override", "plain"]) {
    try {
      const value = await end(kind);
      note(value);
    } catch (error) {
      note((error as Error).message);
    }
  }
  await loops();
  try {
    await replaced();
  } catch (error) {
    note((error as Error).message);
  }
};`,
      "freturn greturn value fthrow gthrow thrown foverride goverride overridden fplain gplain end out00 in10 out10 in11 out11 out20 second",
    ],
    [
      "keeps a do loop's value across an await in its condition",
      `const main = async () => {
  let turn = 0;
  do {
    turn += 1;
    note("t" + turn);
    if (turn === 2) continue;
    await null;
  } while ((await tick(turn)) < 3);
  note("end");
};`,
      "t1 t2 t3 end",
    ],
  ])("%s", async (_title, program, expected) => {
    expect(runInNode(program)).toBe(expected);
    const native = await checkModel(getSource(program, expected), "differential");
    expect(native.status).toBe("success");
    expect(getCounts(native)).toEqual(
      getCounts(await checkModel(getSource(program, expected), "off")),
    );
    const wrong = await checkModel(getSource(program, `${expected}!`), "on");
    expect(wrong.status).toBe("invariant-violation");
  });

  it.each([
    [
      "a tagged template",
      "note(String.raw`a${await tick(1)}b${await tick(2)}`);",
      "a1b2",
      "opaque, opaque, state",
    ],
    [
      "an assignment pattern",
      "const kept = { last: 0 }; let first = 0; [first = await tick(1), kept.last] = [undefined, 2]; note([first, kept.last].join());",
      "1,2",
      "binding, state",
    ],
    [
      "a class",
      "class Made { [await tick(1)] = 2; static last = 3; } note(Object.keys(new Made()) + Made.last);",
      "13",
      "state, result, state",
    ],
  ])(
    "leaves %s to JS.tla, where the code after an await reads a kept state",
    async (_kind, body, expected, frame) => {
      const program = `const main = async () => { ${body} };`;
      expect(runInNode(program)).toBe(expected);
      const native = await checkModel(getSource(program, expected), "differential");
      expect(native.status).toBe("success");
      expect(native.fallbacks.map((entry) => entry[0])).toContainEqual(
        expect.stringMatching(new RegExp(`^suspending: .*: a frame of ${frame}$`)),
      );
      expect(getCounts(native)).toEqual(
        getCounts(await checkModel(getSource(program, expected), "off")),
      );
    },
  );

  it("reports a rejection that no caller handles", async () => {
    const source = (depth: number) =>
      getAsyncChain(depth, 'if (n === 2) throw new Error("late"); await null;');
    const native = await checkModel(source(3), "on");
    expect(native.message).toContain("late");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(source(3), "off")));
  });
});

describe("runs a program's jobs natively", () => {
  it("keeps an async context out of the code after its last job", async () => {
    const program = `import { AsyncLocalStorage } from "node:async_hooks";
const storage = new AsyncLocalStorage<number>();
let seen: string[] = [];
export const run = (value: 1 | 2) => {
  seen = [String(storage.getStore())];
  storage.run(value, () => {
    void Promise.resolve().then(() => { seen.push(String(storage.getStore())); });
  });
};
`;
    const node = spawnSync(
      process.execPath,
      [
        "--input-type=module-typescript",
        "-e",
        `${program}const texts = [];
for (const value of [1, 2]) { run(value); await null; await null; texts.push(seen.join()); }
console.log(JSON.stringify(texts));`,
      ],
      { encoding: "utf8" },
    ).stdout.trim();
    expect(node).toBe('["undefined,1","undefined,2"]');
    const source = `${program}export const isRight = () => seen.length === 0 || ${node}.includes(seen.join());
`;
    const native = await checkModel(source, "differential");
    expect(native.status).toBe("success");
    expect(getCrossed(native, ["RunJobs@"])).toEqual([]);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(source, "off")));
  });

  it.each([
    [
      "exits before it changes the state",
      `if (value === 2) process.exit();
    count = value;`,
      "success",
    ],
    [
      "exits after it changes the state",
      `count = value;
    if (value === 2) process.exit();`,
      "error",
    ],
    [
      "throws an error that no promise handles",
      `count = value;
    if (value === 2) throw new RangeError("lost");`,
      "error",
    ],
  ])("stops where a job %s, as JS.tla does", async (_title, statements, status) => {
    const source = `let count = 0;
export const run = (chosen: 0 | 1 | 2) => {
  void Promise.resolve(chosen).then((value) => {
    ${statements}
  }).then(() => { count += 1; });
};
export const isBounded = () => count < 4;
`;
    const tla = await checkModel(source, "off");
    expect(tla.status).toBe(status);
    for (const mode of ["on", "differential"] as const) {
      const native = await checkModel(source, mode);
      expect([...getCounts(native), native.trace]).toEqual([...getCounts(tla), tla.trace]);
    }
  });

  it("counts the objects of a chain that never ends in a heap budget", async () => {
    const getChain = (condition: string) => `let turns = 0;
const again = () => {
  turns = (turns + 1) % 100;
  if (${condition}) void Promise.resolve().then(again);
};
export const run = () => { again(); };
export const isBounded = () => turns < 100;
`;
    const settings = { maxHeapObjects: 20_000 };
    const endless = await checkModel(getChain("true"), "on", "chain.ts", undefined, settings);
    expect(endless.message).toBe(
      "tla-ts can't check this program within 20000 heap objects and environments",
    );
    const ended = await checkModel(getChain("turns !== 0"), "on", "chain.ts", undefined, settings);
    expect(ended.status).toBe("success");
  });

  it.each([
    ["2,10", "success"],
    ["2,11", "invariant-violation"],
  ])("compiles again for a string that a job runs, for a result of %s", async (last, status) => {
    const source = `let sums: number[] = [];
const Make = Function;
export const run = (count: 1 | 2) => {
  sums = [];
  void Promise.resolve(count)
    .then((value) => {
      sums.push(value);
      return new Make("left", "right", "return left * right")(value, 5) as number;
    })
    .then((value) => { sums.push(value); });
};
export const isRight = () => ["", "1,5", "${last}"].includes(sums.join());
`;
    const native = await checkModel(source, "differential");
    expect(native.status).toBe(status);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(source, "off")));
  });
});

describe("makes the errors of promise jobs natively", () => {
  const getSource = (program: string, expected: string) => `const log: string[] = [];
const make = (text: string) => new Error("bad " + text);
const note = (error: Error) => { log.push(error.message); };
export const run = () => {
  log.length = 0;
  ${program}
};
export const isRight = () => log.length === 0 || log.join() === ${JSON.stringify(expected)};
`;
  const runInNode = (program: string) =>
    spawnSync(
      process.execPath,
      [
        "--input-type=module-typescript",
        "-e",
        `${getSource(program, "")}run(); setTimeout(() => { console.log(log.join()); }, 0);`,
      ],
      { encoding: "utf8" },
    ).stdout.trim();

  it.each([
    [
      "in a reaction and in the reaction after it",
      `void Promise.resolve(1)
    .then((value) => { note(make("a" + value)); throw new TypeError("bad b"); })
    .catch((error) => { note(error); });`,
    ],
    [
      "in a reaction that a reaction adds",
      `void Promise.resolve(1)
    .then(() => Promise.resolve(2).then(() => { note(make("c")); return 3; }))
    .then((value) => { note(new RangeError("bad " + value)); });`,
    ],
    [
      "in a function that an async function calls after an await",
      'void (async () => { await null; note(make("d")); })();',
    ],
    [
      "after an await of an async function that another waits for",
      `const load = async () => { await null; note(make("k")); };
  void (async () => { await load(); })();`,
    ],
    [
      "in a reaction whose promise resolves another",
      `void new Promise((resolve) => {
    void Promise.resolve(1).then(() => { note(make("e")); }).then(resolve);
  }).then(() => { log.push("last"); });`,
    ],
    [
      "in a reaction whose promise resolves a promise that is resolved already",
      `void new Promise((resolve) => {
    void Promise.resolve(1).then(() => { resolve(2); note(make("f")); }).then(resolve);
  });`,
    ],
    [
      "in a reaction whose promise two others wait for",
      `const made = Promise.resolve(1).then(() => { note(make("g")); });
  void (async () => { await made; })();
  void made.then(() => {});`,
    ],
    [
      "in a reaction that an async function waits for",
      `void (async () => { await Promise.resolve(1).then(() => { note(make("h")); }); })();`,
    ],
    ...["all", "allSettled", "any"].map((name) => [
      `in a reaction that Promise.${name} waits for`,
      `void Promise.${name}([Promise.resolve(1).then(() => { note(make("i")); })]);`,
    ]),
  ])("makes an error %s as JS.tla does", async (_title, program) => {
    const expected = runInNode(program);
    expect(expected).toContain("bad ");
    const native = await checkModel(getSource(program, expected), "differential");
    expect(native.status).toBe("success");
    expect(getCrossed(native, ["ErrorBuiltin@", "NativeErrorBuiltin@", "GetV@"])).toEqual([]);
    expect(getCounts(native)).toEqual(
      getCounts(await checkModel(getSource(program, expected), "off")),
    );
    const wrong = await checkModel(getSource(program, `${expected}!`), "on");
    expect(wrong.status).toBe("invariant-violation");
  });

  it("leaves an error after an await of an async generator to JS.tla", async () => {
    const program = `const values = async function* () { await null; note(make("j")); yield 1; };
  void values().next();`;
    const native = await checkModel(getSource(program, "bad j"), "differential");
    expect(native.status).toBe("success");
    expect(getCrossed(native, ["ErrorBuiltin@"])).toHaveLength(1);
    expect(getCounts(native)).toEqual(
      getCounts(await checkModel(getSource(program, "bad j"), "off")),
    );
  });
});

describe("binds a caught error that a closure keeps natively", () => {
  const source = `let read: () => string = () => "none";
let last = "";
export const fail = (size: 1 | 2) => {
  if (last !== "") return;
  try {
    throw Object.assign(new Error("bad " + size), { at: { line: size } });
  } catch (error: any) {
    let turns = 0;
    read = () => {
      turns = (turns + 1) % 3;
      return error.message + turns;
    };
    last = read();
  }
};
export const take = (size: 1 | 2) => {
  if (last !== "") return;
  try {
    throw Object.assign(new Error("bad"), { at: { line: size } });
  } catch ({ at: { line }, name = "none", other = "x" }: any) {
    read = () => {
      line = 3 - line;
      return name + other + line;
    };
    last = read();
  }
};
export const next = () => { last = read(); };
`;

  it("agrees with JS.tla on a name and on a pattern", async () => {
    const right = `${source}export const isRight = () => /^(|none|bad [12][012]|Errorx[12])$/.test(last);\n`;
    const native = await checkModel(right, "differential");
    expect(native.status).toBe("success");
    expect(getCrossed(native, ["NewCatchEnvironment@", "GetV@"])).toEqual([]);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(right, "off")));
  });

  it("stops where JS.tla stops on another result", async () => {
    const wrong = `${source}export const isRight = () => last !== "Errorx1" && last !== "bad 20";\n`;
    const native = await checkModel(wrong, "on");
    expect(native.status).toBe("invariant-violation");
    const tla = await checkModel(wrong, "off");
    expect([...getCounts(native), native.trace]).toEqual([...getCounts(tla), tla.trace]);
  });
});

describe("reads an error's message natively", () => {
  it("agrees with JS.tla on an own, an inherited and a computed message", async () => {
    const source = `let seen = "";
const made = Object.create(new Error("proto"));
export const run = (size: 1 | 2 | 3) => {
  const error: any =
    size === 1
      ? new Error("own")
      : size === 2
        ? made
        : Object.defineProperty(new Error("y"), "message", { get() { return "got " + this.name; } });
  seen = error.message;
};
export const isRight = () => ["", "own", "proto", "got Error"].includes(seen);
`;
    const native = await checkModel(source, "differential");
    expect(native.status).toBe("success");
    expect(getCrossed(native, ["GetV@"])).toEqual([]);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(source, "off")));
  });

  it("stops at the message of an error that Node words itself, as JS.tla does", async () => {
    const source = `let seen = "";
const own: any = Reflect.ownKeys;
export const run = () => {
  try { own(1); } catch (error: any) { seen = error.message; }
};
`;
    const tla = await checkModel(source, "off");
    expect(tla.message).toContain("tla-ts can't read the message that Node writes");
    expect((await checkModel(source, "on")).message).toBe(tla.message);
  });
});

describe("suspends and resumes async functions natively", () => {
  const getAwaitCrossings = (result: EngineResult) =>
    result.crossings.filter((entry) => entry[0] === "AwaitBuiltin@ESRuntime");

  it("keeps a suspended call in a state and resumes it in a later action", async () => {
    const source = `let waiting: ((value: number) => void)[] = [];
let log: string[] = [];
const ask = () => new Promise<number>((resolve) => { waiting.push(resolve); });
const session = async (name: string) => {
  const first = await ask();
  try {
    const second = await ask();
    if (second > first) throw new Error("more");
    log = [...log, name + second].slice(-2);
  } catch (error) {
    log = [...log, name + (error as Error).message].slice(-2);
  }
};
export const start = (name: "a") => { if (waiting.length < 1) void session(name); };
export const answer = (value: 1 | 2) => { waiting.shift()?.(value); };
export const isShort = () => log.length < 3;
`;
    const native = await checkModel(source, "differential");
    expect(native.status).toBe("success");
    expect(getNativeFallbacks(native)).toEqual([]);
    expect(getAwaitCrossings(native)).toEqual([]);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(source, "off")));
  });

  it("goes on with a loop after each await that a later action settles", async () => {
    const source = `let waiting: ((value: number) => void)[] = [];
let seen: number[] = [];
const ask = () => new Promise<number>((resolve) => { waiting.push(resolve); });
const session = async () => {
  for (const turn of [1, 2, 3]) {
    const value = await ask();
    if (value === 2) continue;
    seen = [...seen, turn].slice(-2);
  }
};
export const start = () => { if (waiting.length === 0) void session(); };
export const answer = (value: 1 | 2) => { waiting.shift()?.(value); };
export const isShort = () => seen.length < 3;
`;
    const native = await checkModel(source, "differential");
    expect(native.status).toBe("success");
    expect(getNativeFallbacks(native)).toEqual([]);
    expect(getAwaitCrossings(native)).toEqual([]);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(source, "off")));
  });

  it("stops where a state would keep an operand across an await, as JS.tla does", async () => {
    const source = `let waiting: ((value: number) => void)[] = [];
let sums: string[] = [];
const ask = () => new Promise<number>((resolve) => { waiting.push(resolve); });
const join = (...values: number[]) => values.join();
const session = async () => {
  sums = [...sums, join((await ask()) + (await ask()), await ask())].slice(-2);
};
export const start = () => { if (waiting.length === 0) void session(); };
export const answer = (value: 1 | 2) => { waiting.shift()?.(value); };
export const isShort = () => sums.length < 3;
`;
    const tla = await checkModel(source, "off");
    expect(tla.message).toContain("a suspended call that holds a state");
    for (const mode of ["on", "differential"] as const) {
      const native = await checkModel(source, mode);
      expect([...getCounts(native), native.trace]).toEqual([...getCounts(tla), tla.trace]);
    }
  });

  it("resumes natively from a timer that JS.tla runs", async () => {
    const program = `let log: string[] = [];
const wait = async (name: string) => {
  await new Promise((resolve) => setTimeout(resolve, 0));
  log.push(name);
  await null;
  log.push(name + name);
};
export const run = () => {
  log = [];
  void wait("x");
  void wait("y");
};
`;
    const node = spawnSync(
      process.execPath,
      [
        "--input-type=module-typescript",
        "-e",
        `${program}run(); setTimeout(() => console.log(log.join()), 20);`,
      ],
      { encoding: "utf8" },
    ).stdout.trim();
    expect(node).toBe("x,xx,y,yy");
    const source = `${program}export const isNodeOrder = () => ["", "${node}"].includes(log.join());
`;
    const native = await checkModel(source, "differential");
    expect(native.status).toBe("success");
    expect(getEntries(native, "AwaitBuiltin")).toBeGreaterThan(0);
    expect(getAwaitCrossings(native)).toEqual([]);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(source, "off")));
  });

  it.each([
    ["log.length < 4", "success"],
    ['log.join() !== "lost job,after,end"', "invariant-violation"],
  ])("rejects a call that a state keeps, where %s", async (condition, status) => {
    const source = `let settlers: { resolve: (value: number) => void; reject: (reason: Error) => void }[] = [];
let log: string[] = [];
let steps = 0;
const note = (text: string) => { log = [...log, text].slice(-3); };
const ask = () => new Promise<number>((resolve, reject) => { settlers.push({ resolve, reject }); });
const inner = async (name: string) => {
  const first = await ask();
  note(name + first);
  const second = await ask();
  return second;
};
const outer = async (name: string) => {
  try {
    const value = await inner(name);
    note("got" + value);
  } catch (error) {
    note("lost " + (error as Error).message);
    await null;
    note("after");
  } finally {
    note("end");
  }
};
export const start = (name: "a") => { if (settlers.length === 0 && steps < 4) { steps += 1; void outer(name); } };
export const answer = (value: 1 | 2) => { settlers.shift()?.resolve(value); };
export const refuse = () => { settlers.shift()?.reject(new Error("no")); };
export const refuseLate = () => { const last = settlers.shift(); note("late"); void Promise.resolve().then(() => last?.reject(new Error("job"))); };
export const isRight = () => ${condition};
`;
    const native = await checkModel(source, "differential");
    expect(native.status).toBe(status);
    expect(getNativeFallbacks(native)).toEqual([]);
    expect(getAwaitCrossings(native)).toEqual([]);
    const tla = await checkModel(source, "off");
    expect([...getCounts(native), native.trace]).toEqual([...getCounts(tla), tla.trace]);
  });

  it.each(["1 | 2", "1 | 3"])(
    "stops as JS.tla does where a resumed call writes and then can't go on, for %s",
    async (values) => {
      const source = `let log: string[] = [];
const work = async (value: 1 | 2 | 3) => {
  log.push("a" + value);
  if (value === 3) await new Promise((resolve) => setTimeout(resolve, 0));
  else await null;
  log.push("b");
  if (value !== 1) process.stdin.read();
  await null;
  log.push("c");
};
export const run = (value: ${values}) => { log = []; void work(value); };
export const isShort = () => log.length < 4;
`;
      const tla = await checkModel(source, "off");
      expect(tla.message).toContain("tla-ts can't run the host's process.stdin");
      for (const mode of ["on", "differential"] as const) {
        const native = await checkModel(source, mode);
        expect([...getCounts(native), native.message, native.trace]).toEqual([
          ...getCounts(tla),
          tla.message,
          tla.trace,
        ]);
      }
    },
  );

  it.each([
    ["value", "success"],
    ['value === 2 ? "two" : value', "error"],
  ])(
    "starts a step again in JS.tla where native code writes and then awaits a promise with checked types that settles to %s",
    async (settled, status) => {
      const source = `let release = (_value: any) => {};
let log: string[] = [];
const load = (): Promise<number> => new Promise<any>((resolve) => { release = resolve; });
const work = async (isLate: boolean) => {
  log.push("a");
  if (isLate) await new Promise((resolve) => setTimeout(resolve, 0));
  else await null;
  log.push("b");
  const value = await load();
  log.push("c" + value);
};
export const run = (isLate: boolean) => { log = []; void work(isLate); };
export const finish = (value: 1 | 2) => { if (log.length === 2) release(${settled}); };
export const isShort = () => log.length < 4;
`;
      const settings = { isTypeChecked: true };
      const native = await checkModel(source, "differential", "checked.ts", undefined, settings);
      expect(native.status).toBe(status);
      expect(getNativeFallbacks(native)).toContainEqual([
        "native: an await of a promise whose type is checked",
        expect.any(Number),
      ]);
      const tla = await checkModel(source, "off", "checked.ts", undefined, settings);
      expect([...getCounts(native), native.message, native.trace]).toEqual([
        ...getCounts(tla),
        tla.message,
        tla.trace,
      ]);
    },
  );

  it.each([
    ["2,6,10", "success"],
    ["2,6,11", "invariant-violation"],
  ])(
    "compiles again for a string that a resumed call runs, for a result of %s",
    async (last, status) => {
      const source = `let sums: number[] = [];
const Make = Function;
const work = async (count: 1 | 2, isLate: boolean) => {
  sums.push(count);
  if (isLate) await new Promise((resolve) => setTimeout(resolve, 0));
  else await null;
  sums.push(count * 3);
  sums.push(new Make("left", "right", "return left * right")(count, 5) as number);
};
export const run = (count: 1 | 2, isLate: boolean) => { sums = []; void work(count, isLate); };
export const isRight = () => ["", "1,3,5", "${last}"].includes(sums.join());
`;
      const native = await checkModel(source, "differential");
      expect(native.status).toBe(status);
      expect(getCounts(native)).toEqual(getCounts(await checkModel(source, "off")));
    },
  );

  it.each([
    ["log.length < 5", "success"],
    ['log.slice(-3).join() !== "job,closed,failed"', "invariant-violation"],
  ])("rejects a call that a state keeps in a loop, where %s", async (condition, status) => {
    const source = `let settlers: { resolve: (value: number) => void; reject: (reason: Error) => void }[] = [];
let log: string[] = [];
let isStarted = false;
const note = (text: string) => { log = [...log, text].slice(-4); };
const ask = () => new Promise<number>((resolve, reject) => { settlers.push({ resolve, reject }); });
const names = (list: string[]) => ({
  [Symbol.iterator]: () => {
    let index = 0;
    return {
      next: () => ({ value: list[index], done: index++ >= list.length }),
      return: () => { note("closed"); return {}; },
    };
  },
});
const work = async () => {
  for (const name of names(["a", "b"])) {
    for (let turn = 0; turn < 2; turn++) {
      try {
        const value = await ask();
        note(name + turn + value);
      } catch (error) {
        note((error as Error).message);
        if (turn === 1) throw error;
      }
    }
  }
};
export const start = () => { if (!isStarted) { isStarted = true; void work().then(() => note("done"), () => note("failed")); } };
export const answer = () => { settlers.shift()?.resolve(1); };
export const refuse = (isLate: boolean) => { const next = settlers.shift(); if (isLate) void Promise.resolve().then(() => next?.reject(new Error("job"))); else next?.reject(new Error("no")); };
export const isRight = () => ${condition};
`;
    const native = await checkModel(source, "differential");
    expect(native.status).toBe(status);
    expect(getNativeFallbacks(native)).toEqual([]);
    expect(getAwaitCrossings(native)).toEqual([]);
    const tla = await checkModel(source, "off");
    expect([...getCounts(native), native.trace]).toEqual([...getCounts(tla), tla.trace]);
  });

  it("stops as JS.tla does where a later turn of a loop writes and then can't go on", async () => {
    const source = `let log: string[] = [];
const work = async (last: 1 | 2 | 3, isLate: boolean) => {
  for (let turn = 1; turn < 4; turn++) {
    log.push("a" + turn);
    if (isLate) await new Promise((resolve) => setTimeout(resolve, 0));
    else await null;
    log.push("b" + turn);
    if (turn === last && last < 3) process.stdin.read();
    if (turn === last) break;
  }
  log.push("end");
};
export const run = (last: 2 | 3, isLate: boolean) => { log = []; void work(last, isLate); };
export const isShort = () => log.length < 9;
`;
    const tla = await checkModel(source, "off");
    expect(tla.message).toContain("tla-ts can't run the host's process.stdin");
    for (const mode of ["on", "differential"] as const) {
      const native = await checkModel(source, mode);
      expect([...getCounts(native), native.message, native.trace]).toEqual([
        ...getCounts(tla),
        tla.message,
        tla.trace,
      ]);
    }
  });

  it.each([
    ["value", "success"],
    ['value === 2 ? "two" : value', "error"],
  ])(
    "starts a turn of a loop again in JS.tla where it awaits a promise with checked types that settles to %s",
    async (settled, status) => {
      const source = `let release = (_value: any) => {};
let log: string[] = [];
const load = (): Promise<number> => new Promise<any>((resolve) => { release = resolve; });
const work = async (isLate: boolean) => {
  for (const name of ["a", "b"]) {
    log.push(name);
    if (isLate) await new Promise((resolve) => setTimeout(resolve, 0));
    const value = await load();
    log.push(name + value);
  }
};
export const run = (isLate: boolean) => { if (log.length % 4 === 0) { log = []; void work(isLate); } };
export const finish = (value: 1 | 2) => { if (log.length % 2 === 1) release(${settled}); };
export const isShort = () => log.length < 5;
`;
      const settings = { isTypeChecked: true };
      const native = await checkModel(source, "differential", "checked.ts", undefined, settings);
      expect(native.status).toBe(status);
      expect(getNativeFallbacks(native)).toContainEqual([
        "native: an await of a promise whose type is checked",
        expect.any(Number),
      ]);
      const tla = await checkModel(source, "off", "checked.ts", undefined, settings);
      expect([...getCounts(native), native.message, native.trace]).toEqual([
        ...getCounts(tla),
        tla.message,
        tla.trace,
      ]);
    },
  );

  it.each([
    ["s2,timer12,out job", "success"],
    ["s2,timer22,out job", "invariant-violation"],
  ])("rejects a call that keeps operands, for a log of %s", async (last, status) => {
    const source = `let log: string[] = [];
const totals = { sum: 1 };
const ask = (how: "now" | "job" | "timer", value: number) =>
  new Promise<number>((resolve, reject) => {
    const settle = () => { totals.sum += 10; if (value === 0) reject(new Error(how)); else resolve(value); };
    if (how === "now") settle();
    else if (how === "job") void Promise.resolve().then(settle);
    else setTimeout(settle, 0);
  });
const add = (...parts: number[]) => parts.reduce((left, right) => left + right, 0);
const work = async (how: "now" | "job" | "timer", value: 0 | 1) => {
  try {
    totals.sum += await ask(how, 1);
    log.push("s" + totals.sum);
    log.push("f" + add(totals.sum, await ask(how, value), [5, await ask(how, 2)][0]));
  } catch (error) {
    log.push((error as Error).message + totals.sum);
  } finally {
    const last = 1 + (await ask("job", value));
    log.push("end" + last);
  }
};
export const run = (how: "now" | "job" | "timer", value: 0 | 1) => { log = []; totals.sum = 1; void work(how, value).catch((error) => log.push("out " + error.message)); };
const LOGS = ["", "s2,now12,out job", "s2,job12,out job", "s2,f8,end2", "${last}"];
export const isRight = () => LOGS.includes(log.join());
`;
    const native = await checkModel(source, "differential");
    expect(native.status).toBe(status);
    expect(getNativeFallbacks(native)).toEqual([]);
    expect(getAwaitCrossings(native)).toEqual([]);
    const tla = await checkModel(source, "off");
    expect([...getCounts(native), native.trace]).toEqual([...getCounts(tla), tla.trace]);
  });

  it("stops as JS.tla does where a call that kept an operand writes and then can't go on", async () => {
    const source = `let log: string[] = [];
const later = (value: number) => new Promise<number>((resolve) => setTimeout(() => resolve(value), 0));
const stop = (value: number) => { log.push("s" + value); if (value === 5) process.stdin.read(); return value; };
const work = async (value: 1 | 2, isLate: boolean) => {
  const box = { total: value };
  log.push("a" + box.total);
  box.total += isLate ? await later(3) : await Promise.resolve(3);
  log.push("b" + stop(box.total + (await Promise.resolve(0))));
};
export const run = (value: 1 | 2, isLate: boolean) => { log = []; void work(value, isLate); };
export const isShort = () => log.length < 4;
`;
    const tla = await checkModel(source, "off");
    expect(tla.message).toContain("tla-ts can't run the host's process.stdin");
    for (const mode of ["on", "differential"] as const) {
      const native = await checkModel(source, mode);
      expect([...getCounts(native), native.message, native.trace]).toEqual([
        ...getCounts(tla),
        tla.message,
        tla.trace,
      ]);
    }
  });
});

describe("inlines generator and async function code natively", () => {
  const getSource = (expected: string) =>
    `const log: string[] = [];
function* count(limit: number) {
  for (let i = 0; i < limit; i++) {
    if (i === 1) continue;
    const [_sent = yield i * 10] = [];
  }
  return "end";
}
async function settle(k: number) {
  const items = [...count(3 + k)];
  if (k > 0) return "a" + items.join(".");
  throw new Error("r" + items.join("."));
}
export const step = (n: 0 | 1) => {
  const seen = log.join(",");
  if (seen !== "" && seen !== "r0.20" && seen !== ${JSON.stringify(expected)}) throw new Error("wrong: " + seen);
  log.length = 0;
  settle(n).then(
    (value) => log.push(value),
    (error: Error) => log.push(error.message),
  );
  return seen.length;
};
`;
  const node = spawnSync(
    process.execPath,
    [
      "--input-type=module-typescript",
      "-e",
      `${getSource("")}settle(1).then((value) => console.log(value));`,
    ],
    { encoding: "utf8" },
  ).stdout.trim();

  it("agrees with Node and JS.tla and compiles the script that declares both functions", async () => {
    expect(node).toBe("a0.20.30");
    const native = await checkModel(getSource(node), "differential");
    expect(native.status).toBe("success");
    expect(getNativeFallbacks(native)).toEqual([
      ["native: ProgramRunBody 1 that doesn't compile", 6],
    ]);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(node), "off")));
  });

  it("stops where JS.tla stops on another result", async () => {
    const native = await checkModel(getSource(`${node}!`), "differential");
    expect(native.message).toContain(`wrong: ${node}`);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(`${node}!`), "off")));
  });
});

describe("inlines program code past its size limit natively", () => {
  const getSource = (expected: number) =>
    `const compute = (n: number) => {
  let total = n;
${Array.from({ length: 120 }, (_value, index) => `  total = (total * 3 + ${index}) % 1000;`).join("\n")}
  return ${"(".repeat(80)}total${Array.from({ length: 80 }, (_value, index) => ` + ${index})`).join("")};
};
export const step = (n: 0 | 1) => {
  const nested = compute(n);
  if (n === 1 && nested !== ${expected}) throw new Error("wrong: " + nested);
  return nested % 2;
};
`;
  const node = Number(
    spawnSync(
      process.execPath,
      ["--input-type=module-typescript", "-e", `${getSource(0)}console.log(compute(1));`],
      { encoding: "utf8" },
    ).stdout.trim(),
  );

  it("agrees with Node and JS.tla", async () => {
    expect(node).toBe(4101);
    const native = await checkModel(getSource(node), "differential");
    expect(native.status).toBe("success");
    expect(getNativeFallbacks(native)).toEqual([]);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(node), "off")));
  });

  it("stops where JS.tla stops on another result", async () => {
    const native = await checkModel(getSource(node + 1), "differential");
    expect(native.message).toContain(`wrong: ${node}`);
    expect(getNativeFallbacks(native)).toEqual([]);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(node + 1), "off")));
  });
});

describe("inlines shared program code natively", () => {
  const getSource = (most: number) =>
    `let count = 0;
export const tick = (n: 0 | 1) => {
  const item = { value: count + n };
  if (item.value > ${most}) throw new Error("too far: " + item.value);
  count = item.value % 3;
  return count;
};
`;
  const DECLINED: [string, [string, string]] = [
    "native: Statements15@ProgramCode: a function of a tuple",
    [
      "StatementResult(If11(q1.s, ctx), Val(q1))",
      String.raw`StatementResult(If11(q1.s, ctx), [a, b \in {0} |-> Val(q1)][0, 0])`,
    ],
  ];

  const SHARED: [string, [string, string]] = [
    "native: MemberValue5@ProgramCode: a function of a tuple",
    [
      "PropertyValue(r.s, Val(r), Str(Units2), pos)",
      String.raw`PropertyValue(r.s, [a, b \in {0} |-> Val(r)][0, 0], Str(Units2), pos)`,
    ],
  ];

  it("ranks strings as JS.tla does", async () => {
    const native = await checkModel(getSource(3), "differential");
    const tla = await checkModel(getSource(3), "off");
    expect(native.status).toBe("success");
    expect(getNativeFallbacks(native)).toEqual([]);
    expect(getCounts(native)).toEqual(getCounts(tla));
    expect([native.rankedCount, native.unorderedString]).toEqual([
      tla.rankedCount,
      tla.unorderedString,
    ]);
  });

  it("declines where a parent reads a state an inlined child replaced, as main does", async () => {
    const stale: [string, string] = [
      "StatementResult(If11(q1.s, ctx), Val(q1))",
      "StatementResult(If11(q1.s, ctx), Val(Ok(q1.s, 0)))",
    ];
    const native = await checkModel(getSource(3), "differential", "spec.ts", stale);
    expect(native.status).toBe("success");
    expect(getNativeFallbacks(native)).toEqual([
      ["native: Statements15@ProgramCode: a stale result", 1],
    ]);
    expect(getCounts(native)).toEqual(
      getCounts(await checkModel(getSource(3), "off", "spec.ts", stale)),
    );
  });

  it("reads the raw value an inlined child returns", async () => {
    const units: [string, string] = [
      "MemberValue5(s, ctx, pos) ==\n  LET r == LocalValue(s, 2, Units3) IN IF IsAbrupt(r) THEN r ELSE PropertyValue(r.s, Val(r), Str(Units2), pos)",
      "UnitsOf(s, ctx) == Units2\nMemberValue5(s, ctx, pos) ==\n  LET r == LocalValue(s, 2, Units3) IN IF IsAbrupt(r) THEN r ELSE PropertyValue(r.s, Val(r), Str(UnitsOf(r.s, ctx)), pos)",
    ];
    const native = await checkModel(getSource(3), "differential", "spec.ts", units);
    expect(native.status).toBe("success");
    expect(getNativeFallbacks(native)).toEqual([]);
    expect(getCounts(native)).toEqual(
      getCounts(await checkModel(getSource(3), "off", "spec.ts", units)),
    );
  });

  it("agrees with JS.tla where a declined child is shared", async () => {
    const native = await checkModel(getSource(3), "differential", "spec.ts", SHARED[1]);
    expect(native.status).toBe("success");
    expect(getNativeFallbacks(native)).toEqual([[SHARED[0], 1]]);
    expect(getCounts(native)).toEqual(
      getCounts(await checkModel(getSource(3), "off", "spec.ts", SHARED[1])),
    );
  });

  it("agrees with JS.tla where an inlined child declines to compile partway", async () => {
    const native = await checkModel(getSource(3), "differential", "spec.ts", DECLINED[1]);
    expect(native.status).toBe("success");
    expect(getNativeFallbacks(native)).toEqual([[DECLINED[0], 1]]);
    expect(getCounts(native)).toEqual(
      getCounts(await checkModel(getSource(3), "off", "spec.ts", DECLINED[1])),
    );
  });

  it("stops where JS.tla stops where an inlined child declines to compile partway", async () => {
    const native = await checkModel(getSource(2), "differential", "spec.ts", DECLINED[1]);
    expect(native.message).toContain("too far: 3");
    expect(getNativeFallbacks(native)).toEqual([[DECLINED[0], 1]]);
    expect(getCounts(native)).toEqual(
      getCounts(await checkModel(getSource(2), "off", "spec.ts", DECLINED[1])),
    );
  });
});

describe("resets every variable that one statement declares natively", () => {
  const source = `let log = "";
export const run = () => {
  let found = "";
  for (let pass = 0; pass < 2; pass++) {
    try {
      found += first;
    } catch {
      found += "f";
    }
    try {
      found += second;
    } catch {
      found += "s";
    }
    const first = 1,
      second = 2;
    found += first + second;
  }
  log = found;
};
export const isRight = () => log === "" || log === "fs3fs3";`;

  it("agrees with JS.tla on a variable read before its declaration on a second pass", async () => {
    const native = await checkModel(source, "differential");
    expect(native.status).toBe("success");
    expect(getNativeFallbacks(native)).toEqual([]);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(source, "off")));
  });
});

describe("restores the frame an inlined child saves natively", () => {
  const getSource = (most: number) =>
    `let count = 0;
const bump = (value: number) => {
  const next = value + 1;
  return next;
};
export const tick = (n: 0 | 1) => {
  const before = count;
  const item = { value: bump(before) + n - 1 };
  if (item.value > ${most}) throw new Error("too far: " + item.value);
  count = item.value % 3;
  return before + count;
};
`;
  const code =
    "LET r == Body1([s EXCEPT !.frame = <<Arg(args, 1), Empty>>], f, ctx, args) IN [r EXCEPT !.s.frame = s.frame]";
  const FRAMED: [string, string] = [
    `Code1(s, f, ctx, args) ==\n  ${code}`,
    `Framed1(s, f, ctx, args) == LET r == Body1(s, f, ctx, args) IN [r EXCEPT !.s.frame = s.frame]\nCode1(s, f, ctx, args) ==\n  ${code.replace("Body1", "Framed1")}`,
  ];
  const SAVED: [string, string] = [
    FRAMED[0],
    `Framed1(s, f, ctx, args) == LET r == Body1(s, f, ctx, args) IN [r EXCEPT !.s.frame = s.frame]\nCode1(s, f, ctx, args) ==\n  LET q == [Ok(s, Empty) EXCEPT !.s.frame = s.frame] IN\n  ${code.replace("Body1([s EXCEPT", "Framed1([q.s EXCEPT")}`,
  ];

  it("keeps the frame its parent saved", async () => {
    const native = await checkModel(getSource(3), "differential", "spec.ts", SAVED);
    expect(native.status).toBe("success");
    expect(getNativeFallbacks(native)).toEqual([]);
    expect(getCounts(native)).toEqual(
      getCounts(await checkModel(getSource(3), "off", "spec.ts", SAVED)),
    );
  });

  it("agrees with JS.tla", async () => {
    const native = await checkModel(getSource(3), "differential", "spec.ts", FRAMED);
    expect(native.status).toBe("success");
    expect(getNativeFallbacks(native)).toEqual([]);
    expect(getCounts(native)).toEqual(
      getCounts(await checkModel(getSource(3), "off", "spec.ts", FRAMED)),
    );
  });

  it("stops where JS.tla stops on another result", async () => {
    const native = await checkModel(getSource(2), "differential", "spec.ts", FRAMED);
    expect(native.message).toContain("too far: 3");
    expect(getNativeFallbacks(native)).toEqual([]);
    expect(getCounts(native)).toEqual(
      getCounts(await checkModel(getSource(2), "off", "spec.ts", FRAMED)),
    );
  });
});

describe("keeps the realm of the running code across a crossing", () => {
  const getSource = (expected: string) =>
    `export const step = (n: 0 | 1) => {
  class Made {}
  let text = "";
  try {
    (Made as unknown as () => void)();
  } catch (error) {
    text = (error as Error).constructor.name;
  }
  const after = [Object.getPrototypeOf([n]) === Array.prototype, [n].map((item) => ({ item }))[0].item];
  const result = \`\${text} \${after.join()}\`;
  if (result !== "${expected}" + n) throw new Error("wrong: " + result);
  return result;
};
`;
  const runNode = (expected: string) =>
    spawnSync(
      process.execPath,
      ["--input-type=module-typescript", "-e", `${getSource(expected)}step(0);\nstep(1);`],
      { encoding: "utf8" },
    );

  it("agrees with Node and JS.tla", async () => {
    expect(runNode("TypeError true,").status).toBe(0);
    const native = await checkModel(getSource("TypeError true,"), "default");
    expect(native.status).toBe("success");
    expect(getCallEntries(native)).toBeGreaterThan(0);
    expect(native.crossings).not.toEqual([]);
    expect(native.fallbacks).toEqual([]);
    expect(getCounts(native)).toEqual(
      getCounts(await checkModel(getSource("TypeError true,"), "off")),
    );
  });

  it("stops where Node and JS.tla stop on another result", async () => {
    expect(runNode("TypeError false,").stderr).toContain("wrong: TypeError true,0");
    const native = await checkModel(getSource("TypeError false,"), "default");
    expect(native.message).toContain("wrong: TypeError true,0");
    expect(getCounts(native)).toEqual(
      getCounts(await checkModel(getSource("TypeError false,"), "off")),
    );
  });
});

describe("calls each function in its own realm", () => {
  const body = `const other = Reflect.get(globalThis, "$262").createRealm();
const mapped = other.Array.prototype.map.call([1, 2], (item: number) => [{ item }]);
const keys = other.Object.keys({ a: 1 });
const makers = other.Array.prototype.map.call([1], () => () => []);
const makeRegExp = other.eval("(function () { 'use strict'; return /a/; })");
makeRegExp().exec("xay");
const Made = other.eval("0, class {}");
let error;
try {
  Made();
} catch (caught) {
  error = caught;
}
const made = [{}];
const result = [
  Object.getPrototypeOf(mapped) === other.Array.prototype,
  Object.getPrototypeOf(mapped[0]) === Array.prototype,
  Object.getPrototypeOf(mapped[0][0]) === Object.prototype,
  Object.getPrototypeOf(keys) === other.Array.prototype,
  error instanceof other.TypeError,
  error instanceof TypeError,
  Object.getPrototypeOf(made) === Array.prototype,
  Object.getPrototypeOf(made[0]) === Object.prototype,
  Object.getPrototypeOf(makers[0]()) === Array.prototype,
  other.RegExp.lastMatch === "a",
].join();
`;
  const getSource = (expected: string) =>
    `${body}if (result !== "${expected}") throw new Error("wrong: " + result);\n`;
  const node: unknown = runInContext(
    `${stripTypeScriptTypes(body.replace('Reflect.get(globalThis, "$262").createRealm()', "newGlobal()"))}result;`,
    Object.assign(createContext(constants.DONT_CONTEXTIFY), {
      newGlobal: () => runInContext("globalThis", createContext(constants.DONT_CONTEXTIFY)),
    }),
  );

  it("agrees with Node and JS.tla", async () => {
    expect(node).toBe("true,true,true,true,true,false,true,true,true,true");
    const native = await checkTest262Script(getSource(String(node)), "default");
    expect(native.status).toBe("success");
    expect(getEntries(native, "Program")).toBeGreaterThan(0);
    expect(native.fallbacks).toEqual([]);
    expect((await checkTest262Script(getSource(String(node)), "off")).status).toBe("success");
  });

  it("stops where JS.tla stops on another result", async () => {
    const wrong = "true,false,false,false,true,false,false,false,false,false";
    const native = await checkTest262Script(getSource(wrong), "default");
    expect(native.status).not.toBe("success");
    expect(native.message).toEqual((await checkTest262Script(getSource(wrong), "off")).message);
  });
});

describe("suspends in patterns, loops and handlers", () => {
  const source = `const log: string[] = [];
const later = (value: number) => Promise.resolve(value);
async function* counts() {
  try {
    for (let index = 0; index < 2; index++) yield await later(index);
  } finally {
    log.push("closed");
  }
}
function* pairs(): Generator<string, void, string> {
  const { [yield "key"]: first = yield "default" } = { other: "none" } as Record<string, string>;
  const [head = yield "head", ...rest] = [undefined, first] as string[];
  const [, second = yield "second", ...others] = ["one", "two", "three"];
  log.push([head, rest.join(), second, others.join()].join("-"));
}
const run = async () => {
  for (const item of [1, 2]) log.push("of" + (await later(item)));
  for (const key in { left: 1, right: 2 }) log.push(key + (await later(3)));
  let turns = 0;
  do {
    if ((await later(turns)) === 1) continue;
    log.push("turn" + turns);
  } while (++turns < (await later(3)));
  for await (const count of counts()) log.push("count" + count);
  for await (const count of counts()) if (count === 0) break;
  log.push([await later(4), ...(await Promise.all([later(5), 6]))].join());
  switch (await later(1)) {
    case await later(1):
      log.push("case");
  }
  try {
    await Promise.reject(new Error("thrown"));
  } catch (error) {
    log.push(String(await later(7)) + (error as Error).message);
  }
};
const iterator = pairs();
for (const answer of ["", "missing", "given", "first"]) iterator.next(answer);
`;

  const node = spawnSync(
    process.execPath,
    ["--input-type=module-typescript", "-e", `${source}await run();\nconsole.log(log.join(" "));`],
    { encoding: "utf8" },
  ).stdout.trim();

  const getSource = (expected: string) => `${source}let isDone = false;
run().then(() => { isDone = true; });
export const step = (_n: 0) => {
  const seen = log.join(" ");
  if (!isDone || seen !== ${JSON.stringify(expected)}) throw new Error("wrong: " + seen);
  return 0;
};
`;

  it("agrees with Node and JS.tla", async () => {
    expect(node).toContain(
      "first-given-two-three of1 of2 left3 right3 turn0 turn2 count0 count1 closed closed",
    );
    const native = await checkModel(getSource(node), "differential");
    expect(native.message ?? "").toBe("");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(node), "off")));
  });

  it("stops where JS.tla stops on another result", async () => {
    const native = await checkModel(getSource(""), "differential");
    expect(native.message).toContain("wrong: first-given-two-three");
  });
});

describe("binds receivers and calls proxy traps natively", () => {
  const body = `const log = [];
const sloppy = (0, eval)("(function (note) { note.push(typeof this, this === globalThis); return this; })");
const Made = (0, eval)("(function (value) { this.value = value; })");
sloppy(log);
sloppy.call(null, log);
sloppy.call("text", log);
sloppy.call(log, log).push(new Made(3).value);
class Derived extends Made {}
log.push(new Derived(4).value);
const proxied = new Proxy({ held: 5 }, {
  get(target, key, receiver) {
    return key in target ? target[key] : [String(key), receiver === proxied, receiver === heir].join("/");
  },
});
const heir = Object.create(proxied);
log.push(proxied.held, proxied.other, heir.other);
const result = log.join();
`;
  const getSource = (expected: string) =>
    `${body}if (result !== "${expected}") throw new Error("wrong: " + result);\n`;
  const node: unknown = runInNewContext(`${body}result;`);

  it("agrees with Node and JS.tla", async () => {
    expect(node).toBe(
      "object,true,object,true,object,false,object,false,3,4,5,other/true/false,other/false/true",
    );
    const native = await checkTest262Script(getSource(String(node)), "differential");
    expect(native.message ?? "").toBe("");
    expect(native.status).toBe("success");
    expect((await checkTest262Script(getSource(String(node)), "off")).status).toBe("success");
  });
});

describe("calls a sloppy function that needs an environment natively", () => {
  it.each([
    [
      "the global object where a call gives undefined or null",
      `function read() { return (() => this === globalThis)(); }
const result = [read(), read.call(null), read.apply(null), read.bind(undefined)(), (0, { read }.read)()].join();`,
      "true,true,true,true,true",
    ],
    [
      "the object that a call gives",
      `const holder = { arrow() { return (() => this === holder)(); }, plain: function () { return this === holder; } };
const result = [holder.arrow(), holder.plain(), holder.arrow.call(5)].join();`,
      "true,true,false",
    ],
    [
      "a new wrapper object for each primitive",
      `function box() { return this; }
function name() { return typeof this + Object.prototype.toString.call(this) + this.toString(); }
const text = box.call("ab");
const result = [...[1, "ab", true, 5n, Symbol("key")].map((value) => name.call(value)), text.length, text[1], box.call(1) === box.call(1)].join();`,
      "object[object Number]1,object[object String]ab,object[object Boolean]true,object[object BigInt]5,object[object Symbol]Symbol(key),2,b,false",
    ],
    [
      "the new object in a constructor",
      `function Base(size) { this.size = size; this.read = () => this.size; }
Base.prototype.double = function () { return this.size * 2; };
function Derived() { Base.call(this, 4); }
Derived.prototype = Object.create(Base.prototype);
function Other() { return { own: 1 }; }
class Extended extends Base { constructor() { super(3); } }
const result = [new Base(2).read(), new Derived().double(), new Other().own, new Extended().double()].join();`,
      "2,8,1,6",
    ],
    [
      "arguments that alias the parameters",
      `function write(first, second) { first = 9; arguments[1] = 8; return [arguments[0], second, arguments.length].join(); }
function remove(first) { delete arguments[0]; first = 5; return arguments[0]; }
const count = function (left) { return left === 0 ? "done" : arguments.callee(left - 1); };
const result = [write(1, 2), remove(1), count(3)].join();`,
      "9,8,2,,done",
    ],
    [
      "the last of two parameters with one name",
      `function last(value, value) { return [value, arguments[0], arguments[1]].join(); }
function write(value, other, value) { value = 7; return [value, arguments[0], arguments[2]].join(); }
const result = [last(1, 2), last(1), write(1, 2, 3)].join("|");`,
      "2,1,2|,1,|7,1,7",
    ],
    [
      "a write to an undeclared name and to a read-only one",
      `const frozen = Object.freeze({ kept: 1 });
function write() { made = 3; frozen.kept = 5; frozen.added = 5; undefined = 1; return [typeof made, frozen.kept, frozen.added, undefined].join(); }
const result = [write(), made, Object.getOwnPropertyDescriptor(globalThis, "made").configurable, delete globalThis.made, typeof made].join();`,
      "number,1,,,3,true,true,undefined",
    ],
    [
      "a callback that a built-in calls without a this",
      `const isGlobal = function () { return this === globalThis; };
const result = [[1].map(isGlobal), [1].map(isGlobal, null), [2, 1].sort(function (left, right) { return this === globalThis ? left - right : 0; }), "a".replace("a", isGlobal), Array.from([1], isGlobal), [1].map(function () { return typeof this; }, 5)].join("|");`,
      "true|true|1,2|true|true|object",
    ],
  ])("gives %s", async (_name, body, expected) => {
    const getSource = (text: string) =>
      `${body}\nif (result !== ${JSON.stringify(text)}) throw new Error(result);\n`;
    expect(spawnSync(process.execPath, ["-e", getSource(expected)]).status).toBe(0);
    const native = await checkSloppyScript(getSource(expected), "differential-nested");
    expect(native.status).toBe("success");
    expect(getNativeFallbacks(native)).toEqual([]);
    const wrong = await checkSloppyScript(getSource("wrong"), "on");
    expect(wrong.status).toBe("error");
    expect(getCounts(wrong)).toEqual(getCounts(await checkSloppyScript(getSource("wrong"), "off")));
  });

  it("agrees with Node and JS.tla on a function that a block declares", async () => {
    const getSource = (expected: string) =>
      `function declare(isOn) { const before = typeof inner; if (isOn) { function inner() { return "in"; } } return [before, typeof inner].join(); }
function keep() { let name = 1; { function name() {} } return typeof name; }
const result = [declare(true), declare(false), keep()].join("|");
if (result !== "${expected}") throw new Error(result);
`;
    const expected = "undefined,function|undefined,undefined|number";
    expect(spawnSync(process.execPath, ["-e", getSource(expected)]).status).toBe(0);
    expect((await checkSloppyScript(getSource(expected), "differential-nested")).status).toBe(
      "success",
    );
    const wrong = await checkSloppyScript(getSource("wrong"), "on");
    expect(wrong.status).toBe("error");
    expect(getCounts(wrong)).toEqual(getCounts(await checkSloppyScript(getSource("wrong"), "off")));
  });

  it("gives the global object of the function's realm", async () => {
    const getSource = (expected: string) =>
      `const other = Reflect.get(globalThis, "$262").createRealm();
const read = other.eval("(function () { return () => this; })");
const result = [read()() === other.eval("globalThis"), read()() === globalThis].join();
if (result !== "${expected}") throw new Error(result);
`;
    const native = await checkTest262Script(getSource("true,false"), "differential");
    expect(native.status).toBe("success");
    expect(getNativeFallbacks(native)).toEqual([]);
    const wrong = await checkTest262Script(getSource("false,true"), "on");
    expect(wrong.status).toBe("error");
    expect(getCounts(wrong)).toEqual(
      getCounts(await checkTest262Script(getSource("false,true"), "off")),
    );
  });
});

describe("starts a run in its state's realm after a run falls back in another realm", () => {
  const body = `const other = Reflect.get(globalThis, "$262").createRealm();
const sloppy = other.eval("(function () { 'a'.replace(/a/, () => ({})); return typeof this; })");
const kind = sloppy();
const make = () => () => [];
const result = [kind, Object.getPrototypeOf(make()()) === Array.prototype].join();
`;
  const getSource = (expected: string) =>
    `${body}if (result !== "${expected}") throw new Error("wrong: " + result);\n`;
  const node: unknown = runInContext(
    `"use strict";\n${stripTypeScriptTypes(body.replace('Reflect.get(globalThis, "$262").createRealm()', "newGlobal()"))}result;`,
    Object.assign(createContext(constants.DONT_CONTEXTIFY), {
      newGlobal: () => runInContext("globalThis", createContext(constants.DONT_CONTEXTIFY)),
    }),
  );

  it("agrees with Node and JS.tla", async () => {
    expect(node).toBe("object,true");
    const native = await checkTest262Script(getSource(String(node)), "default");
    expect(native.status).toBe("success");
    expect(native.fallbacks).toEqual([
      ["native: regexp functional replace non-primitive return", 2],
    ]);
    expect((await checkTest262Script(getSource(String(node)), "off")).status).toBe("success");
  });

  it("stops where JS.tla stops on another result", async () => {
    const native = await checkTest262Script(getSource("object,false"), "default");
    expect(native.status).not.toBe("success");
    expect(native.message).toEqual(
      (await checkTest262Script(getSource("object,false"), "off")).message,
    );
  });
});

describe("walks the heap again where a copy replaces a template's strings", () => {
  const getSource = (
    text: string,
  ) => `const tagged = (parts: TemplateStringsArray): readonly string[] => parts;
const site = () => tagged\`one\`;
let kept: readonly string[] = site();
let isKept = true;
export const copy = () => {
  kept = Object.assign(["one"], { raw: ["one"] });
};
export const restore = () => {
  kept = site();
};
export const isOne = () => isKept && kept[0] === "one" && site()[0] === "${text}";
`;

  it("agrees with JS.tla", async () => {
    const native = await checkModel(getSource("one"), "differential");
    expect(native.status).toBe("success");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource("one"), "off")));
  });

  it("stops where JS.tla stops on another result", async () => {
    const native = await checkModel(getSource("two"), "differential");
    expect(native.status).toBe("invariant-violation");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource("two"), "off")));
  });
});

describe("keeps the parts of its starting states that differ, as Node does", () => {
  it.each([
    {
      title: "in one property",
      choice: "let bag!: { first: 0 | 1 | 2; second: 0 | 1 };",
      starts: [0, 1, 2].flatMap((first) =>
        [0, 1].map((second) => `let bag = { first: ${first}, second: ${second} };`),
      ),
      source:
        "const start = bag.first * 2 + bag.second;\nexport const swap = () => {\n  bag = { first: bag.second, second: bag.first === 0 ? 0 : 1 };\n};\n",
      calls: ["swap()"],
      read: "[start, bag]",
    },
    {
      title: "in the number of objects that the module makes",
      choice: "let count!: 0 | 1 | 2 | 3;",
      starts: [0, 1, 2, 3].map((count) => `let count = ${count};`),
      source:
        "const cells = Array.from({ length: count }, (_value, index) => ({ index }));\nconst last = { cells, seen: new Set(cells) };\nexport const drop = () => {\n  const cell = cells.pop();\n  if (cell) last.seen.delete(cell);\n};\n",
      calls: ["drop()"],
      read: "[count, cells, last.seen.size]",
    },
    {
      title: "in the object that a property, a closure and a weak map hold",
      choice: "let isFirst!: boolean;",
      starts: ["let isFirst = false;", "let isFirst = true;"],
      source:
        "const left = { size: 1 };\nconst right = { size: 1 };\nconst chosen = { held: isFirst ? left : right };\nconst sizes = new WeakMap([[isFirst ? right : left, 3]]);\nconst getOther = (() => {\n  const other = isFirst ? right : left;\n  return () => other;\n})();\nexport const change = () => {\n  chosen.held.size = (sizes.get(getOther()) ?? 9) - chosen.held.size;\n};\n",
      calls: ["change()"],
      read: "[isFirst, left, right, chosen, getOther()]",
    },
    {
      title: "in whether the module writes to a global object",
      choice: "let count!: 0 | 1 | 2;",
      starts: [0, 1, 2].map((count) => `delete Math.held;\nlet count = ${count};`),
      source:
        "const shared = Math as { held?: { total: number } };\nif (count < 2) shared.held = { total: count };\nexport const add = () => {\n  shared.held = { total: ((shared.held?.total ?? 3) + 1) % 5 };\n};\n",
      calls: ["add()"],
      read: "[count, shared.held]",
    },
    {
      title: "in the order of its properties, a hole and the kind of a key",
      choice: "let kind!: 0 | 1 | 2 | 3;",
      starts: [0, 1, 2, 3].map((kind) => `let kind = ${kind};`),
      source:
        'const entry: Record<string, unknown> = kind === 0 ? { a: 1, b: 2 } : { b: 2, a: 1 };\nconst list: unknown[] = kind === 2 ? [undefined] : Array(1);\nconst names = new Map<unknown, number>([[kind === 3 ? "1" : 1, 1]]);\nlet text = "";\nexport const read = (isLong: boolean) => {\n  text = isLong ? `${Object.keys(entry).join("")}${0 in list}${names.has("1")}` : "";\n};\n',
      calls: ["read(true)", "read(false)"],
      read: "[kind, text]",
    },
  ])("$title", async (example) => {
    const expected = example.starts
      .map((start) => countStatesInNode(`${start}\n${example.source}`, example.calls, example.read))
      .reduce((total, count) => total + count, 0);
    const result = await checkModel(`${example.choice}\n${example.source}`, "default");
    expect([result.status, result.distinct], result.message).toEqual(["success", expected]);
  });
});

describe("runs Node's own URL classes", () => {
  const readUrl = (address: string) => {
    const url = new URL(address);
    url.searchParams.append("key", "value");
    return [url.href, new URLSearchParams(url.search).get("a")].join();
  };
  const getSource = (expected: string) => `const url = new URL("http://host/path?a=1");
url.searchParams.append("key", "value");
const text = [url.href, new URLSearchParams(url.search).get("a")].join();
if (text !== ${JSON.stringify(expected)}) throw new Error("wrong: " + text);
let isDone = false;
export const finish = () => {
  isDone = true;
};
`;

  it("as Node and JS.tla do", async () => {
    const result = await checkModel(getSource(readUrl("http://host/path?a=1")), "differential");
    expect(result.message).toBeUndefined();
    expect(result.distinct).toBe(2);
  });

  it("rejects another result", async () => {
    expect((await checkModel(getSource(""), "off")).message).toContain(
      "wrong: http://host/path?a=1&key=value,1",
    );
  });
});
