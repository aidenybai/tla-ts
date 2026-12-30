import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vite-plus/test";
import { check, compile } from "../../src/index";
import { createRecord, formatState } from "../../src/values";
import { runCli, runNode } from "./typescript-cli-harness";

const directory = mkdtempSync(join(tmpdir(), "tla-ts-waiting-tasks-"));
process.env.TLA_TS_WAITING_SEARCH = "1";
afterAll(() => {
  delete process.env.TLA_TS_WAITING_SEARCH;
  rmSync(directory, { recursive: true, force: true });
});

const run = (source: string, args: string[] = ["-workers", "1"]) => {
  writeFileSync(join(directory, "spec.ts"), source);
  const result = runCli(directory, [...args, "spec.ts"]);
  return {
    status: result.status,
    stdout: result.stdout,
    counts: /(\d+) states generated.*, (\d+) distinct states found/
      .exec(result.stdout)
      ?.slice(1, 3),
    waited: /found no error in (\d+) distinct states/.exec(result.stdout)?.[1],
    steps: Array.from(result.stdout.matchAll(/^State \d+: <(.+?) line \d/gm), (match) => match[1]),
  };
};

const getDoor = (
  timer: string,
  closing = "",
) => `const store = { isOpen: true, isBroken: false, isStarted: false };
let timer: NodeJS.Timeout | undefined;
const write = () => {
  if (!store.isOpen) store.isBroken = true;
};
export const start = async () => {
  if (store.isStarted || !store.isOpen) return;
  store.isStarted = true;
  ${timer}
};
export const close = (): undefined => {
  store.isOpen = false;
  ${closing}
};
export const isNeverBroken = () => !store.isBroken;
`;

describe("finds a violation that needs another action before a waiting task", () => {
  it.each([
    ["timer = setTimeout(write, 100);", 'Timer("start")'],
    ["setImmediate(write);", "Immediates"],
    ["await new Promise((resolve) => setTimeout(resolve, 100));\n  write();", 'Timer("start")'],
  ])("%s", (timer, step) => {
    const checked = run(getDoor(timer));
    expect(checked.stdout).toContain("Error: Invariant isNeverBroken is violated.");
    expect(checked.steps).toEqual(["start", "close", step]);
    expect(checked.status).toBe(12);
  });

  it("in a timer that another timer sets", () => {
    const checked = run(getDoor("setTimeout(() => setTimeout(write, 100), 100);"));
    expect(checked.steps).toEqual(["start", "close", 'Timer("start")', 'Timer("start")']);
    expect(checked.status).toBe(12);
  });

  it("and none in the program that clears the timer", () => {
    const checked = run(getDoor("timer = setTimeout(write, 100);", "clearTimeout(timer);"));
    expect(checked.stdout).toContain("Model checking completed. No error has been found.");
    expect(checked.waited).toBe("5");
    expect(checked.status).toBe(0);
  });

  it("at a timer that the module sets as it loads", () => {
    const checked = run(`const store = { isReady: false, isEarly: false };
setTimeout(() => (store.isReady = true), 10);
export const use = () => {
  if (!store.isReady) store.isEarly = true;
};
export const isNeverEarly = () => !store.isEarly;
`);
    expect(checked.steps).toEqual(["use"]);
    expect(checked.status).toBe(12);
  });

  it("whose steps do the same in Node", () => {
    const source = getDoor("timer = setTimeout(write, 100);");
    expect(run(source).steps).toEqual(["start", "close", 'Timer("start")']);
    writeFileSync(
      join(directory, "run.mts"),
      `import * as model from "./spec.ts";
const seen = [model.isNeverBroken()];
void model.start();
seen.push(model.isNeverBroken());
model.close();
seen.push(model.isNeverBroken());
await new Promise((resolve) => setTimeout(resolve, 200));
console.log([...seen, model.isNeverBroken()].join());
`,
    );
    expect(runNode(directory, "run.mts").stdout).toBe("true,true,true,false\n");
  });

  it("with -workers 4", () => {
    const checked = run(getDoor("timer = setTimeout(write, 100);"), ["-workers", "4"]);
    expect(checked.steps).toEqual(["start", "close", 'Timer("start")']);
    expect(checked.status).toBe(12);
  });

  it("but not with -dfid or -simulate, whose note says so", () => {
    for (const args of [
      ["-dfid", "6"],
      ["-simulate", "num=20", "-depth", "6"],
    ]) {
      const checked = run(getDoor("timer = setTimeout(write, 100);"), args);
      expect(checked.stdout).toContain("so it doesn't check what happens when another action runs");
      expect(checked.stdout).not.toContain("second search");
      expect(checked.status).toBe(0);
    }
  });

  it("where TLA.view leaves out what waits", () => {
    const checked = run(`import { TLA } from "tla";
${getDoor("timer = setTimeout(write, 100);")}export const shape = TLA.view(() => [store.isOpen, store.isBroken]);
`);
    expect(checked.steps).toEqual(["start", "close", 'Timer("start")']);
    expect(checked.status).toBe(12);
  });
});

const WAITING_KEY = createRecord([["goal", "waiting"]]);

const compileWaiting = async (source: string) => {
  const spec = await compile({ source, fileName: "spec.ts" });
  return { ...spec, ...(await spec.learnKeys?.([WAITING_KEY])) };
};

const countWaiting = async (source: string) => {
  const result = await check({ ...(await compileWaiting(source)), onPrint: () => {} });
  expect(result.status).toBe("success");
  return [result.generatedStates, result.distinctStates];
};

const getOrders = async (length: number, functions: string) => {
  const spec = await compileWaiting(`const store = { log: "" };
const add = (name: string) => {
  store.log += name;
};
${functions}
export const isUnfinished = () => store.log.length < ${length};
`);
  const orders = new Set<string>();
  const result = await check({
    ...spec,
    isContinued: true,
    onPrint: () => {},
    onProgress: (progress) => {
      if (progress.kind !== "violation") return;
      const last = progress.violation.trace.at(-1);
      const log = last && /log \|-> "(\w+)"/.exec(formatState(last.state))?.[1];
      if (log !== undefined) orders.add(log);
    },
  });
  expect(result.status).toBe("invariant-violation");
  return [...orders].toSorted();
};

const getCall = (name: string, body: string) => `export const call${name} = () => {
  if (store.log.includes("${name}")) return;
  add("${name}");
  ${body}
};`;

// Node.js 26.15.1 showed each of these orders, and no other, over 1,100 runs of each program with random busy loops.
describe("runs timers and immediates in each order that Node can", () => {
  it.each([
    [
      "a longer timer first",
      'setTimeout(add, 3, "x");\n  setTimeout(add, 1, "y");',
      ["Axy", "Ayx"],
    ],
    ["a shorter timer first", 'setTimeout(add, 1, "x");\n  setTimeout(add, 3, "y");', ["Axy"]],
    ["equal delays", 'setTimeout(add, 1.9, "x");\n  setTimeout(add, 1.2, "y");', ["Axy"]],
    ["a delay of 0", 'setTimeout(add, 1, "x");\n  setTimeout(add, 0, "y");', ["Axy"]],
    [
      "a line that a late timer starts",
      'setTimeout(add, 3, "x");\n  setTimeout(add, 2, "y");\n  setTimeout(add, 3, "z");',
      ["Axyz", "Axzy", "Ayxz"],
    ],
    [
      "a line whose head is cleared",
      'const timer = setTimeout(add, 3, "x");\n  setTimeout(add, 2, "y");\n  setTimeout(add, 3, "z");\n  clearTimeout(timer);',
      ["Ayz", "Azy"],
    ],
    [
      "a line that is cleared and starts again",
      'const timer = setTimeout(add, 3, "x");\n  setTimeout(add, 2, "y");\n  clearTimeout(timer);\n  setTimeout(add, 3, "z");',
      ["Ayz"],
    ],
    [
      "an immediate and a timer",
      'setImmediate(add, "i");\n  setTimeout(add, 1, "x");',
      ["Aix", "Axi"],
    ],
    [
      "a timer and an immediate that a timer sets",
      'setTimeout(() => {\n    add("x");\n    setTimeout(add, 1, "y");\n    setImmediate(add, "i");\n  }, 1);',
      ["Axiy"],
    ],
    [
      "an immediate that a timer sets and an earlier timer",
      'setTimeout(() => {\n    add("x");\n    setImmediate(add, "i");\n  }, 1);\n  setTimeout(add, 1, "y");',
      ["Axiy", "Axyi"],
    ],
    [
      "a timer and an immediate that an immediate sets",
      'setImmediate(() => {\n    add("i");\n    setTimeout(add, 1, "x");\n    setImmediate(add, "j");\n  });',
      ["Aijx", "Aixj"],
    ],
    [
      "a round of immediates that a timer adds to",
      'setTimeout(() => {\n    add("x");\n    setImmediate(add, "j");\n  }, 1);\n  setImmediate(add, "i");\n  setTimeout(add, 1, "z");',
      ["Aixjz", "Aixzj", "Axijz", "Axzij"],
    ],
  ])("%s", async (_name, body, orders) => {
    expect(await getOrders(orders[0].length, getCall("A", body))).toEqual(orders);
  });

  it("no call between two immediates of one call", async () => {
    expect(
      await getOrders(
        4,
        `${getCall("A", 'setImmediate(add, "i");\n  setImmediate(add, "j");')}\n${getCall("C", "")}`,
      ),
    ).toEqual(["ACij", "AijC", "CAij"]);
  });

  it("a call between two immediates of two calls", async () => {
    expect(
      await getOrders(
        5,
        `${getCall("A", 'setImmediate(add, "i");\n  setTimeout(add, 1, "x");')}\n${getCall("B", 'setImmediate(add, "j");')}`,
      ),
    ).toEqual(
      "ABijx ABixj ABxij AiBjx AiBxj AixBj AxBij AxiBj BAjix BAjxi BAxji BjAix BjAxi".split(" "),
    );
  });
});

const getStart = (body: string, head = "") => `${head}
const store = { total: 0, isStarted: false, handle: undefined as unknown };
const add = (left: { value: number }, right: { value: number }) => {
  store.total = left.value * 10 + right.value;
};
const addBack = (left: { value: number }, right: { value: number }) => {
  store.total = left.value + right.value * 10;
};
export const start = (way: 1 | 2) => {
  if (store.isStarted) return;
  store.isStarted = true;
  ${body}
};
export const isSmall = () => store.total < 99;
`;

describe("keeps two states apart only by what a waiting task holds", () => {
  it.each([
    [
      "the ids and the order of its objects: 1 state waits",
      "const first = way === 1 ? { value: 1 } : undefined;\n  const right = { value: 2 };\n  setTimeout(add, 5, first ?? { value: 1 }, right);",
      [4, 3],
    ],
    [
      "its callback: 2 wait",
      "setTimeout(way === 1 ? add : addBack, 5, { value: 1 }, { value: 2 });",
      [5, 5],
    ],
    [
      "an object that only its arguments reach: 2 wait",
      "setTimeout(add, 5, { value: way }, { value: 2 });",
      [5, 5],
    ],
    [
      "its delay: 2 wait, and 1 after both",
      "setTimeout(add, way * 5, { value: 1 }, { value: 2 });",
      [5, 4],
    ],
    [
      "its kind: 2 wait, and 1 after both",
      "if (way === 1) setTimeout(add, 5, { value: 1 }, { value: 2 });\n  else setImmediate(add, { value: 1 }, { value: 2 });",
      [5, 4],
    ],
    [
      "its place in line: 2 wait",
      "const timers = [add, addBack];\n  if (way === 1) timers.reverse();\n  for (const timer of timers) setTimeout(timer, 5, { value: 1 }, { value: 2 });",
      [7, 7],
    ],
    [
      "its this value: 2 wait, 2 after one, and 1 after both",
      "const one = setTimeout(add, 5, { value: 1 }, { value: 2 });\n  const two = setTimeout(add, 5, { value: 1 }, { value: 2 });\n  store.handle = way === 1 ? one : two;",
      [7, 6],
    ],
  ])("%s", async (_name, body, counts) => {
    expect(await countWaiting(getStart(body))).toEqual(counts);
  });

  it("its context of AsyncLocalStorage: 2 wait", async () => {
    const counts = await countWaiting(
      getStart(
        "storage.run(way, () => {\n    setTimeout(() => {\n      store.total = storage.getStore() ?? 0;\n    }, 5);\n  });",
        'import { AsyncLocalStorage } from "node:async_hooks";\nconst storage = new AsyncLocalStorage<number>();',
      ),
    );
    expect(counts).toEqual([5, 5]);
  });
});

const TOAST = `export const store = { shown: 0 };
export const show = () => {
  store.shown = Math.min(store.shown + 1, 3);
  setTimeout(() => {
    store.shown = Math.max(0, store.shown - 1);
  }, 3000);
};
export const isBounded = () => store.shown <= LIMIT;
`;

const CHAIN = `let done = 0;
export const run = async () => {
  await new Promise<void>((resolve) => {
    let left = 100;
    const tick = () => {
      left--;
      if (left === 0) resolve();
      else setTimeout(tick, 0);
    };
    setTimeout(tick, 0);
  });
  done = 1;
};
export const isFlag = () => done < 2;
`;

const UNFINISHED = "No error has been found, but the second search isn't complete.";

const CALLS_LINE =
  "It kept at most 2 calls waiting at once, and left out more calls of show at spec.ts:2. -calls 3 raises this limit.";

describe("says what the second search leaves out", () => {
  it("only where TLA_TS_WAITING_SEARCH turns that search on", () => {
    delete process.env.TLA_TS_WAITING_SEARCH;
    try {
      const checked = run(getDoor("timer = setTimeout(write, 100);"));
      expect(checked.stdout).toContain("Model checking completed. No error has been found.");
      expect(checked.stdout).not.toContain("second search");
      expect(checked.status).toBe(0);
    } finally {
      process.env.TLA_TS_WAITING_SEARCH = "1";
    }
  });

  it.each([
    ["-workers", "1"],
    ["-workers", "4"],
    ["-workers", "1", "-continue"],
    ["-workers", "1", "-tool"],
    ["-workers", "1", "-coverage", "1"],
  ])("with %s %s %s", (...args) => {
    const checked = run(TOAST.replace("LIMIT", "2"), args);
    expect(checked.stdout).toContain(UNFINISHED);
    expect(checked.stdout).toContain(
      `It found no error in 3 distinct states, but it isn't complete. ${CALLS_LINE} The counts, the coverage and the dump describe the first search only.`,
    );
    expect(checked.stdout).not.toContain("Model checking completed");
    expect(checked.status).toBe(0);
  });

  it("and finds with -calls 3 a violation that needs a third waiting call", () => {
    const checked = run(TOAST.replace("LIMIT", "2"), ["-workers", "1", "-calls", "3"]);
    expect(checked.steps).toEqual(["show", "show", "show"]);
    expect(checked.status).toBe(12);
  });

  it("where 2 calls of different functions wait", () => {
    const calls = ["One", "Two", "Three"].map((name) => getCall(name, `setTimeout(add, 5, "");`));
    const checked = run(
      `const store = { log: "" };\nconst add = (name: string) => {\n  store.log += name;\n};\n${calls.join("\n")}\nexport const isShort = () => store.log.length < 99;\n`,
    );
    expect(checked.stdout).toContain("It kept at most 2 calls waiting at once");
  });

  it("at the same 1,000 states with 1 worker and with 4", () => {
    const notes = ["1", "4"].map((workers) => {
      const checked = run(CHAIN, ["-workers", workers]);
      expect(checked.status).toBe(0);
      expect(checked.stdout).toContain(UNFINISHED);
      return /A second search .*/.exec(checked.stdout)?.[0];
    });
    expect(notes[0]).toContain("It stopped at its limit of 1000 states.");
    expect(notes[1]).toBe(notes[0]);
  });

  it("such as a temporal claim, which the first search checks", () => {
    const checked = run(`import { TLA } from "tla";
const store = { phase: "idle" as "idle" | "loading" | "done" };
export const load = () => {
  if (store.phase !== "idle") return;
  store.phase = "loading";
  setTimeout(() => {
    store.phase = "done";
  }, 100);
};
export const finishes = TLA.leadsTo(
  () => store.phase === "loading",
  () => store.phase === "done",
);
`);
    expect(checked.stdout).toContain("It didn't check finishes.");
    expect(checked.stdout).toContain(UNFINISHED);
    expect(checked.status).toBe(0);
  });

  it("where it reaches something that tla-ts can't run", () => {
    const checked = run(
      getDoor('setTimeout(() => {\n    if (!store.isOpen) void fetch("");\n  }, 5);'),
    );
    expect(checked.stdout).toContain("It stopped early: tla-ts can't run the host's fetch");
    expect(checked.stdout).toContain(UNFINISHED);
    expect(checked.status).toBe(0);
  });

  it.each([1, 3])("to a program that checks it with %i workers", async (workers) => {
    const spec = await compile({ source: TOAST.replace("LIMIT", "2"), fileName: "toast.ts" });
    const result = await check({ ...spec, workers, onPrint: () => {} });
    expect([result.status, result.distinctStates]).toEqual(["success", 1]);
    expect(result.waiting).toEqual({
      distinctStates: 3,
      limits: [{ kind: "calls", most: 2, names: ["show"] }],
    });
  });

  it("and nothing about a program without a timer", async () => {
    const source =
      "let count = 0;\nexport const add = () => {\n  count = 1;\n};\nexport const isSmall = () => count < 2;\n";
    const result = await check({
      ...(await compile({ source, fileName: "add.ts" })),
      onPrint: () => {},
    });
    expect([result.status, result.distinctStates, result.waiting]).toEqual([
      "success",
      2,
      undefined,
    ]);
  });
});

describe("checks what a waiting task does", () => {
  it("such as an error that it throws", () => {
    const checked = run(
      getDoor(
        'setTimeout(() => {\n    if (!store.isOpen) throw new TypeError("closed");\n  }, 5);',
      ),
    );
    expect(checked.stdout).toContain('"a timer that start sets throws: closed (at spec.ts:6)"');
    expect(checked.steps).toEqual(["start", "close"]);
    expect(checked.status).toBe(14);
  });

  it("such as a call that rejects after another action", () => {
    const checked =
      run(`const store = { user: { name: "Ada" } as { name: string } | undefined, name: "" };
export const load = async (id: 1) => {
  await new Promise((resolve) => setTimeout(resolve, 5));
  store.name = store.user!.name;
};
export const leave = () => {
  store.user = undefined;
};
export const isKnown = () => store.name.length < 9;
`);
    expect(checked.stdout).toContain(
      "\"load rejects: TypeError: Cannot read properties of undefined (reading 'name') (arguments <<1>>, at spec.ts:2)\"",
    );
    expect(checked.status).toBe(14);
  });

  it("such as an exit with an error code", () => {
    const checked = run(
      getDoor("setTimeout(() => {\n    if (!store.isOpen) process.exit(3);\n  }, 5);"),
    );
    expect(checked.stdout).toContain('"the program exits with code 3"');
    expect(checked.status).toBe(14);
  });

  it("and hides what waits from the program", () => {
    const checked = run(`const store = { keys: 0, isStarted: false };
const before = Reflect.ownKeys(globalThis).length;
export const start = () => {
  if (store.isStarted) return;
  store.isStarted = true;
  setTimeout(() => {}, 5);
};
export const count = () => {
  store.keys = Reflect.ownKeys(globalThis).length;
};
export const isHidden = () => store.keys === 0 || store.keys === before;
`);
    expect(checked.stdout).toContain("Model checking completed. No error has been found.");
  });
});
