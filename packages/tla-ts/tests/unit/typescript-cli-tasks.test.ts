import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vite-plus/test";
import { runCli } from "./typescript-cli-harness";

const directory = mkdtempSync(join(tmpdir(), "tla-ts-tasks-"));
afterAll(() => rmSync(directory, { recursive: true, force: true }));

const UNCHECKED =
  "tla-ts runs the callback before the next action, so it doesn't check what happens when another action runs first";

const getLimitLine = (call: string) =>
  `tla-ts keeps at most 2 calls of ${call} waiting for a timer or an immediate at once, so it doesn't check one more. -calls 3 raises the limit`;

const check = (source: string, args: string[] = ["-workers", "1"], file = "spec.ts") => {
  writeFileSync(join(directory, file), source);
  const result = runCli(directory, [...args, file]);
  return {
    status: result.status,
    stdout: result.stdout,
    notes: result.stdout.split("\n").filter((line) => line.endsWith(UNCHECKED)),
    limits: result.stdout.split("\n").filter((line) => line.startsWith("tla-ts keeps at most")),
  };
};

const getStore = (delayed: string, imports = "") => `${imports}
export const store = { isOpen: true, isBroken: false, isStarted: false };
const write = () => {
  if (!store.isOpen) store.isBroken = true;
};
export const start = async () => {
  if (store.isStarted || !store.isOpen) return;
  store.isStarted = true;
  ${delayed}
};
export const close = () => {
  store.isOpen = false;
};
export const isNeverBroken = () => !store.isBroken;
`;

describe("says which action leaves a task that tla-ts runs before the next action", () => {
  it.each([
    [
      "const { port1, port2 } = new MessageChannel();\n  port1.onmessage = write;\n  port2.postMessage(1);",
      "sends a message to a MessagePort",
      "",
    ],
    [
      "const cell = new Int32Array(new SharedArrayBuffer(4));\n  const wait = Atomics.waitAsync(cell, 0, 0);\n  if (wait.async) void wait.value.then(write);\n  Atomics.notify(cell, 0);",
      "wakes a wait of Atomics.waitAsync",
      "",
    ],
    ['deflate("a", write);', "starts work in node:zlib", 'import { deflate } from "node:zlib";'],
  ])("%s", (delayed, task, imports) => {
    const checked = check(getStore(delayed, imports));
    expect(checked.notes).toEqual([`start at spec.ts:6 ${task}. ${UNCHECKED}`]);
    expect(checked.status).toBe(0);
    expect(checked.stdout).toContain(
      "6 states generated, 4 distinct states found, 0 states left on queue.",
    );
  });

  it.each([
    "setTimeout(write, 100);",
    "setTimeout(write, 0);",
    "setTimeout(() => setTimeout(write, 100), 100);",
    "await new Promise((resolve) => setTimeout(resolve, 100));\n  write();",
    "setImmediate(write);",
  ])("but checks close before %s", (delayed) => {
    const checked = check(getStore(delayed));
    expect(checked.notes).toEqual([]);
    expect(checked.stdout).toContain("Error: Invariant isNeverBroken is violated.");
    expect(checked.status).toBe(12);
  });

  it.each([
    "Promise.resolve().then(write);",
    "process.nextTick(write);",
    "clearTimeout(setTimeout(write, 100));",
  ])("and nothing for %s", (delayed) => {
    const checked = check(getStore(delayed));
    expect(checked.notes).toEqual([]);
    expect(checked.status).toBe(0);
  });
});

const TWO_ACTIONS = `export const store = { isOn: false, isUp: false };
export const turn = () => {
  setTimeout(() => (store.isOn = !store.isOn), 10);
};
export const lift = () => {
  setImmediate(() => (store.isUp = !store.isUp));
};
export const both = () => turn();
export const isFine = () => true;
`;

describe("names each function once", () => {
  it("or not at all in a short simulation that never reaches a third call", () => {
    const checked = check(TWO_ACTIONS, ["-simulate", "num=20", "-depth", "5"]);
    const lines = ["both at spec.ts:8", "lift at spec.ts:5", "turn at spec.ts:2"].map(getLimitLine);
    expect(checked.notes).toEqual([]);
    expect(checked.limits).toHaveLength(new Set(checked.limits).size);
    expect(lines).toEqual(expect.arrayContaining(checked.limits));
    expect(checked.status).toBe(0);
  });

  it.each([
    ["-workers", "1"],
    ["-workers", "4"],
    ["-dfid", "4"],
    ["-simulate", "num=100", "-depth", "20", "-seed", "1"],
  ])("with %s %s", (...args) => {
    const checked = check(TWO_ACTIONS, args);
    expect(checked.notes).toEqual([]);
    expect(checked.limits.toSorted()).toEqual(
      ["both at spec.ts:8", "lift at spec.ts:5", "turn at spec.ts:2"].map(getLimitLine),
    );
    expect(checked.status).toBe(0);
  });

  it("in the same order with 4 workers, which are the first to run some", () => {
    const source = `export const store = { count: 0, isDone: false };
const parts = ((strings: TemplateStringsArray) => strings)\`a\`;
export const add = (step: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8) => {
  store.count = (store.count + step) % 2000;
};
export const finish = () => {
  if (store.count === 1500) setTimeout(() => (store.isDone = true), 10);
};
export const wake = () => {
  if (store.count > 700) setImmediate(() => (store.isDone = true));
};
export const poll = () => {
  if (store.count === 1500 || store.count === 400) setTimeout(() => (store.isDone = true), 10);
};
export const isFine = () => parts.length === 1;
`;
    const several = check(source, ["-workers", "4"]);
    expect(several.notes).toEqual([]);
    expect(several.limits.toSorted()).toEqual(
      ["finish at spec.ts:6", "poll at spec.ts:12", "wake at spec.ts:9"].map(getLimitLine),
    );
    expect(several.limits).toEqual(check(source).limits);
    expect(several.status).toBe(0);
  });

  it("in the same order with 4 workers for tasks that run at the end of their call", () => {
    const source = `export const store = { count: 0, isDone: false };
const parts = ((strings: TemplateStringsArray) => strings)\`a\`;
const setDone = () => {
  store.isDone = true;
};
const sendDone = () => {
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = setDone;
  port2.postMessage(1);
};
export const add = (step: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8) => {
  store.count = (store.count + step) % 2000;
};
export const finish = () => {
  if (store.count === 1500) sendDone();
};
export const wake = () => {
  if (store.count <= 700) return;
  const cell = new Int32Array(new SharedArrayBuffer(4));
  const wait = Atomics.waitAsync(cell, 0, 0);
  if (wait.async) void wait.value.then(setDone);
  Atomics.notify(cell, 0);
};
export const poll = () => {
  if (store.count === 1500 || store.count === 400) sendDone();
};
export const isFine = () => parts.length === 1;
`;
    const several = check(source, ["-workers", "4"]);
    expect(several.notes).toEqual([
      `poll at spec.ts:24 sends a message to a MessagePort. ${UNCHECKED}`,
      `wake at spec.ts:17 wakes a wait of Atomics.waitAsync. ${UNCHECKED}`,
      `finish at spec.ts:14 sends a message to a MessagePort. ${UNCHECKED}`,
    ]);
    expect(several.notes).toEqual(check(source).notes);
    expect(several.stdout).toContain("4000 distinct states found");
  });
});

describe("says so for other code that leaves a task", () => {
  it("such as a method of a class", () => {
    const checked = check(`export class Door {
  isOpen = false;
  open() {
    setTimeout(() => (this.isOpen = !this.isOpen), 10);
  }
}
export const door = new Door();
export const isFine = () => true;
`);
    expect(checked.limits).toEqual([getLimitLine("Door.open at spec.ts:3")]);
  });

  it("such as an export of a CommonJS module", () => {
    const checked = check(
      `const store = { isOn: false };
module.exports.turn = () => {
  setTimeout(() => (store.isOn = !store.isOn), 10);
};
module.exports.isFine = () => true;
`,
      ["-workers", "1"],
      "spec.cjs",
    );
    expect(checked.limits).toEqual([getLimitLine("turn at spec.cjs:2")]);
  });

  it("such as an invariant that waits", () => {
    const checked = check(`export const store = { count: 0 };
export const flip = () => {
  store.count = 1 - store.count;
};
export const isSteady = async () => {
  const before = store.count;
  await new Promise((resolve) => setTimeout(resolve, 5));
  return store.count === before;
};
`);
    expect(checked.notes).toEqual([]);
    expect(checked.stdout).toContain(
      "tla-ts can't tell whether isSteady is an invariant: it resolves to false",
    );
    expect(checked.status).toBe(75);
  });

  it("such as the module itself", () => {
    const checked = check(`export const store = { isReady: false, isEarly: false };
setTimeout(() => (store.isReady = true), 10);
export const use = () => {
  if (!store.isReady) store.isEarly = true;
};
export const isNeverEarly = () => !store.isEarly;
`);
    expect(checked.notes).toEqual([]);
    expect(checked.stdout).toContain("Error: Invariant isNeverEarly is violated.");
  });
});

const COUNTER = `class Counter {
  count = 0;
  bump(by: number) {
    this.count = (this.count + by) % 4;
  }
}
const total = new Counter();
`;

describe("says so in a module whose functions are its only checks", () => {
  it("such as for a function that changes an object", () => {
    const checked = check(`${COUNTER}export const later = (by: 1 | 2) => {
  setTimeout(() => total.bump(by), 10);
};
`);
    expect(checked.limits).toEqual([getLimitLine("later at spec.ts:8")]);
    expect(checked.stdout).toContain("28 distinct states found");
  });

  it("such as for a function that takes what another one makes", () => {
    const checked = check(`${COUNTER}class Box {
  readonly value: number;
  constructor(value: number) {
    this.value = value;
  }
}
export const box = (value: 1 | 2): Box => new Box(value);
export const later = (item: Box) => {
  setTimeout(() => total.bump(item.value), 10);
};
export const add = (by: 1 | 2) => total.bump(by);
`);
    expect(checked.limits).toEqual([getLimitLine("later at spec.ts:15")]);
    expect(checked.stdout).toContain("28 distinct states found");
  });

  it("such as for the module itself, whose functions Node may call first", () => {
    const checked = check(`${COUNTER}setTimeout(() => total.bump(1), 10);
export const getCount = () => total.count;
`);
    expect(checked.notes).toEqual([]);
    expect(checked.stdout).toContain("2 distinct states found");
  });
});

describe("says nothing where no other action can run first", () => {
  it("such as in a script", () => {
    const checked = check("setTimeout(() => {}, 10);\n");
    expect([checked.status, checked.notes]).toEqual([0, []]);
  });

  it("such as in a module without state", () => {
    const checked = check(`export const later = async (isOn: boolean) => {
  await new Promise((resolve) => setTimeout(resolve, 5));
  return isOn;
};
export const isSame = async (isOn: boolean) => (await later(isOn)) === isOn;
`);
    expect([checked.status, checked.notes]).toEqual([0, []]);
  });
});

describe("blames no other function for the timer of a call that stops", () => {
  it.each([
    ["wait", "", ""],
    ["isFine", "item: { by: 1 | 2 }", "return true;"],
  ])("at code that tla-ts can't run, in %s(%s)", (name, parameter, end) => {
    const checked = check(`let count = 0;
export const add = () => {
  count = (count + 1) % 3;
};
export const ${name} = (${parameter}) => {
  setTimeout(() => {
    if (count === 2) void fetch("http://localhost");
  }, 10);
  ${end}
};
`);
    expect(checked.limits).toEqual([getLimitLine(`${name} at spec.ts:5`)]);
    expect(checked.stdout).toContain("tla-ts can't run the host's fetch");
    expect(checked.status).toBe(75);
  });

  it.each(["1", "4"])("in the proof of a counter, with -workers %s", (workers) => {
    const checked = check(
      `type Digit = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
const store = { count: 0 };
let isLate = false;
export const add = (first: Digit, second: Digit, third: Digit, fourth: Digit) => {
  store.count++;
};
export const wait = () => {
  setTimeout(() => {
    isLate = store.count === 2;
  }, 10);
};
export const isFine = () => !isLate;
`,
      ["-workers", workers],
    );
    expect(checked.limits).toEqual([getLimitLine("wait at spec.ts:7")]);
    expect(checked.status).toBe(12);
  });
});

it("stops with -checkTypes at a step whose timers poll for a change that only a later call makes", () => {
  const checked = check(
    `let isReady = false;
const poll = () => {
  if (!isReady) setTimeout(poll);
};
export const start = () => {
  poll();
};
export const markReady = () => {
  isReady = true;
};
export const isKnown = () => typeof isReady === "boolean";
`,
    ["-checkTypes"],
  );
  expect(checked.status).toBe(75);
  expect(checked.stdout).toContain(
    "tla-ts can't end the step: the tasks that start with a call of poll repeat a state, which Node runs forever unless another call ends them, and tla-ts runs each task a step queues before its next call",
  );
});
