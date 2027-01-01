import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { createContext, Script } from "node:vm";
import { describe, expect, it } from "vite-plus/test";
import { createClockCover, hasNewTime } from "../../src/clock-cover";
import { proveCounter } from "../../src/endless-counter";
import { getStateHash } from "../../src/fingerprints";
import { check } from "../../src/parallel";
import { createRecord, createTuple, type Value } from "../../src/values";
import { createRandom } from "./random";
import { type CheckSettings, createStepEngineHarness } from "./step-engine-harness";
import { copyFixtures, runCli } from "./typescript-cli-harness";

const harness = createStepEngineHarness();
const early = createStepEngineHarness(1);
const later = createStepEngineHarness(undefined, 600);
const soon = createStepEngineHarness(undefined, undefined, 15);
const once = createStepEngineHarness(undefined, undefined, 60);
const twice = createStepEngineHarness(undefined, 200, 60);
const NO_DEADLOCK = "CHECK_DEADLOCK FALSE";
const checkModel = (source: string, settings?: CheckSettings) =>
  harness.checkModel(source, "default", undefined, undefined, {
    config: NO_DEADLOCK,
    maxStoredValues: 200_000,
    ...settings,
  });

const THROTTLE = `let last = 0;
let calls = 0;
export const run = () => {
  const now = Date.now();
  if (now - last > 100) {
    last = now;
    calls = 1;
  }
};
`;

const LIMITER = `let windowStart = 0;
let used = 0;
export const request = () => {
  const now = Date.now();
  if (now - windowStart >= 1000) {
    windowStart = now;
    used = 0;
  }
  if (used < 2) used += 1;
};
`;

const TIMED_STEP = `let calls = 0;
let slow = 0;
export const run = () => {
  const start = performance.now();
  calls = (calls + 1) % 5;
  if (performance.now() - start > 5) slow = 1;
};
`;

const PACK_IMPORT = `import { deflateRaw } from "node:zlib";\n`;
const PACK = `let size = 0;
export const pack = () => {
  if (size === 0) deflateRaw("a", (_error, packed) => { size = packed.length; });
};
`;
const PACKED_THROTTLE = `${PACK_IMPORT}let last = 0;
let runs = 0;
export const run = () => {
  const now = performance.now();
  if (now - last < 100) return;
  last = now;
  runs = (runs + 1) % 3;
};
${PACK}`;

const PACKED_SETTINGS: CheckSettings = { maxStoredValues: 3_000_000 };

const DOUBLE_CLICK = `let last = 0;
let isDouble = false;
export const click = () => {
  const now = Date.now();
  isDouble = now - last < 300;
  last = now;
};
`;

const SLIDING_WINDOW = `let times: number[] = [];
export const hit = () => {
  const now = Date.now();
  times = times.filter((time) => now - time < 1000);
  if (times.length < 2) times.push(now);
};
`;

const TWO_THROTTLES = `let first = 0;
let second = 0;
export const runFirst = () => {
  const now = performance.now();
  if (now - first > 100) first = now;
};
export const runSecond = () => {
  const now = performance.now();
  if (now - second > 100) second = now;
};
`;

const CLASS_THROTTLE = `export class Throttle {
  last = 0;
  count = 0;
  run() {
    const now = performance.now();
    if (now - this.last < 50) return;
    this.last = now;
    this.count = (this.count + 1) % 3;
  }
}
const throttle = new Throttle();
export const run = () => {
  throttle.run();
};
`;

const STORED_TIME = `let last = 0;
let previous = 0;
let runs = 0;
export const run = () => {
  if (runs === 3) return;
  previous = last;
  last = Date.now();
  runs++;
};
export const holds = () => runs <= 3 && typeof previous === "number";
`;

const CREATED_CODE = `let last = 0;
let runs = 0;
export const run = () => {
  if (runs === 3) return;
  last = Date.now();
  if (runs === 2 && new Function("return " + runs)() !== 2) return;
  runs++;
};
export const holds = () => runs <= 3 && typeof last === "number";
`;

const COMPARED_TIME = `let isLate = false;
export const run = () => {
  isLate = Date.now() > 1000;
};
export const holds = () => typeof isLate === "boolean";
`;

const LOADED_TIME = `const started = Date.now();
let runs = 0;
export const run = () => {
  if (runs < 3) runs++;
};
export const holds = () => runs <= 3 && typeof started === "number";
`;

const NO_TIME = `let runs = 0;
export const run = () => {
  if (runs < 3) runs++;
};
export const holds = () => runs <= 3;
`;

const getInvariant = (condition: string) => `export const holds = () => ${condition};\n`;

describe("ends a check whose later states allow only times that an earlier state allows", () => {
  it.each([
    ["a throttle", THROTTLE, "calls <= 1", 2, 3],
    ["a rate limiter", LIMITER, "used <= 2", 5, 9],
    ["a step that times itself", TIMED_STEP, "calls < 5", 11, 23],
    [
      "a double click, whose loosest state comes last",
      DOUBLE_CLICK,
      'typeof isDouble === "boolean"',
      5,
      11,
    ],
    ["a sliding window", SLIDING_WINDOW, "times.length <= 2", 3, 8],
    ["two throttles", TWO_THROTTLES, "first !== -1 && second !== -1", 5, 11],
  ])("of %s", async (_title, source, condition, distinct, generated) => {
    expect(await checkModel(source + getInvariant(condition))).toMatchObject({
      status: "success",
      distinct,
      generated,
      queued: 0,
    });
  });

  it("of a throttle beside node:zlib", async () => {
    const source = PACKED_THROTTLE + getInvariant("runs < 3");
    expect(await checkModel(source, PACKED_SETTINGS)).toMatchObject({
      status: "success",
      distinct: 8,
      queued: 0,
    });
  });

  it("with the same counts on four workers", () => {
    const directory = copyFixtures("passing");
    writeFileSync(join(directory, "step.ts"), CLASS_THROTTLE + getInvariant("throttle.count < 3"));
    for (const workers of ["1", "4"]) {
      const result = runCli(directory, ["-noGenerateSpecTE", "-workers", workers, "step.ts"]);
      expect(result.stdout).toContain(
        "77 states generated, 38 distinct states found, 0 states left on queue.",
      );
    }
  });
});

describe("reports the failure that the whole search reports", () => {
  it("of a throttle that runs four times", async () => {
    const source = THROTTLE.replace("calls = 1", "calls += 1") + getInvariant("calls < 4");
    const result = await checkModel(source);
    const whole = await checkModel(source, { coverage: 1 });
    expect(result.status).toBe("invariant-violation");
    expect(result.trace).toHaveLength(5);
    expect(result.trace).toEqual(whole.trace);
  });

  it("of an order in which node:zlib's work finishes, beside a throttle", async () => {
    const source = `${PACKED_THROTTLE}let done = "";
export const packBoth = () => {
  if (done !== "") return;
  deflateRaw("a", () => { done += "a"; });
  deflateRaw("b", () => { done += "b"; });
};
${getInvariant('done !== "ba"')}`;
    const result = await checkModel(source, PACKED_SETTINGS);
    expect(result.status).toBe("invariant-violation");
    expect(result.trace.at(-1)).toContain("task order");
  });

  it("two steps after a state that covers a dropped one", async () => {
    const source = `let last = 0;
let presses = 0;
export const run = () => {
  const now = Date.now();
  if (now - last > 100) last = now;
};
export const press = () => {
  if (last > 250) presses += 1;
};
${getInvariant("presses < 2")}`;
    const result = await checkModel(source);
    const whole = await checkModel(source, { coverage: 1 });
    expect(result.status).toBe("invariant-violation");
    expect(result.trace).toHaveLength(4);
    expect(result.trace).toEqual(whole.trace);
    expect(result.distinct).toBeLessThan(whole.distinct);
  });
});

const COUNTED_FAILURE = `class Store {
  count = 0;
}
const store = new Store();
let last = 0;
let isArmed = false;
export const run = () => {
  last = Date.now();
};
export const runLate = () => {
  const now = Date.now();
  if (now > 100) last = now;
};
export const add = () => {
  store.count++;
};
export const turn = () => {
  isArmed = !isArmed;
};
export const fail = () => {
  if (isArmed && last > 250) throw new Error("late");
};
`;

it("reports a failure that the proof about a counter finds beside a stored time", async () => {
  const settings = { config: NO_DEADLOCK, maxStoredValues: 200_000 };
  const result = await early.checkModel(COUNTED_FAILURE, "default", undefined, undefined, settings);
  const whole = await checkModel(COUNTED_FAILURE, { coverage: 1 });
  expect(result.message).toContain("late");
  expect(result.trace).toEqual(whole.trace);
  expect(result.distinct).toBeLessThan(whole.distinct);
});

const STORE = `class Store {
  count = 0;
}
const store = new Store();
`;
const ADD = `export const add = () => {
  store.count++;
};
`;
const COUNTED_RUNS = STORE + THROTTLE.replace("calls = 1", "calls = 1;\n    store.count++");
const COUNTED_CALLS = STORE + THROTTLE.replace(/};\n$/, "  store.count++;\n};\n");
const COUNTED_LIMITER = STORE + LIMITER.replace(/};\n$/, "  store.count++;\n};\n");
const TURN = `let mode = 0;
let copy = 0;
export const turn = () => {
  mode = (mode + 1) % 3;
  copy = mode;
};
`;
const getRuns = (condition: string) => `${STORE}const first = 0;
const deadline = 10_000;
const isOpen = (time: number) => time < deadline;
let last = 0;
let budget = 100;
${TURN}export const run = () => {
  const now = Date.now();
  if (${condition} && now - last > 100) {
    last = now;
    store.count++;
  }
};
`;
const ALTERNATING_RUNS = `${STORE}let last = 0;
let isReady = false;
${TURN}export const rest = () => {
  if (isReady) return;
  last = performance.now();
  isReady = true;
};
export const run = () => {
  const now = performance.now();
  if (isReady && now < 10_000 && now - last > 100) {
    isReady = false;
    store.count++;
  }
};
`;
const checkCounted = (source: string, engine = early) =>
  engine.checkModel(source, "default", undefined, undefined, {
    config: NO_DEADLOCK,
    maxStoredValues: 200_000,
  });

describe("proves that nothing reads a counter beside a stored time", () => {
  it.each([
    ["a throttle with the counter in a step of its own", STORE + THROTTLE + ADD, "calls <= 1"],
    [
      "a throttle that starts at the current time",
      STORE + THROTTLE.replace("let last = 0", "let last = Date.now()") + ADD,
      "calls <= 1",
    ],
    ["a throttle that counts each call", COUNTED_CALLS, "calls <= 1"],
    ["a throttle that counts each run", COUNTED_RUNS, "calls <= 1"],
    ["a rate limiter that counts each call", COUNTED_LIMITER, "used <= 2"],
    [
      "a throttle beside a setting that changes before the counter",
      STORE + TURN.replace("let copy = 0;\n", "").replace("  copy = mode;\n", "") + THROTTLE + ADD,
      "calls <= 1",
    ],
  ])("in %s", async (_title, source, condition) => {
    expect(await checkCounted(source + getInvariant(condition))).toMatchObject({
      status: "success",
      counter: { name: "store.count", isCountingUp: true },
    });
  });

  it.each([
    ["a counter in a model", STORE + ADD],
    ["a throttle that counts each run", COUNTED_RUNS],
  ])("in %s that imports node:zlib and never compresses", async (_title, steps) => {
    const source = `${PACK_IMPORT}${steps}${PACK.replace("size === 0", "size === 1")}${getInvariant("size === 0")}`;
    expect(await checkCounted(source)).toMatchObject({
      status: "success",
      counter: { name: "store.count", isCountingUp: true },
    });
  });

  it.each([
    ["an unset time", COUNTED_LIMITER],
    ["the current time", COUNTED_LIMITER.replace("windowStart = 0", "windowStart = Date.now()")],
  ])("in a rate limiter with many states in the queue, from %s", async (_title, source) => {
    const model = source + getInvariant("used <= 2");
    expect(await checkCounted(model, later)).toMatchObject({
      status: "success",
      counter: { name: "store.count", isCountingUp: true },
    });
  });

  it("with a later try, after an early one picks another number", async () => {
    const source = `${STORE}const last = Date.now();
let phase = 0;
export const wait = () => {
  if (phase < 180) phase++;
  else if (Date.now() >= last) store.count++;
};
`;
    expect(await checkCounted(source, twice)).toMatchObject({
      status: "success",
      counter: { name: "store.count", isCountingUp: true },
    });
    expect((await checkCounted(source, once)).message).toContain("within 200000 stored values");
  });

  it("with a later try of a number that failed early", async () => {
    const source = `${STORE}const last = Date.now();
let phase = 0;
export const step = () => {
  if (phase < 90 && phase <= store.count) phase++;
  else if (Date.now() >= last) store.count++;
};
`;
    expect(await checkCounted(source, twice)).toMatchObject({
      status: "success",
      counter: { name: "store.count", isCountingUp: true },
    });
    expect((await checkCounted(source, once)).message).toContain("within 200000 stored values");
  });

  it("early, where each new state comes from one without a time", async () => {
    expect(await checkCounted(COUNTED_CALLS, once)).toMatchObject({
      status: "success",
      counter: { name: "store.count", isCountingUp: true },
    });
  });

  it("early, and finds a failure of such a model in the proof", async () => {
    const model =
      COUNTED_CALLS.replace("calls = 1", "calls = Math.min(calls + 1, 5)") +
      getInvariant("calls <= 4");
    const result = await checkCounted(model, soon);
    expect(result.status).toBe("invariant-violation");
    expect(result.trace).toEqual((await checkModel(model, { coverage: 1 })).trace);
    expect(result.distinct).toBeLessThan((await checkModel(model)).distinct);
  });

  it("but not early where an invariant of such a model reads the counter", async () => {
    const model = COUNTED_CALLS + getInvariant("store.count < 12");
    const result = await checkCounted(model, soon);
    expect(result.status).toBe("invariant-violation");
    expect(result.trace).toEqual((await checkModel(model, { coverage: 1 })).trace);
  });

  it("but not early in a model that stores no time", async () => {
    const source = STORE + TURN + ADD;
    expect((await checkCounted(source, once)).message).toContain("within 200000 stored values");
    expect(await checkCounted(source, twice)).toMatchObject({ status: "success" });
  });

  it.each([
    ["Date.now() can never reach", getRuns("now < Number.MAX_SAFE_INTEGER")],
    [
      "Date.now() can go back from",
      getRuns("now - first < 10_000").replace("first = 0", "first = Date.now()"),
    ],
  ])("where the runs have a limit that %s", async (_title, source) => {
    expect(await checkCounted(source, twice)).toMatchObject({
      status: "success",
      counter: { name: "store.count", isCountingUp: true },
    });
  });

  it.each([
    ["a number", getRuns("now < 10_000")],
    ["a number on the left", getRuns("10_000 > now")],
    ["a variable", getRuns("now < deadline")],
    ["a call", getRuns("isOpen(now)")],
    ["a sum", getRuns("now + 5_000 < 15_000")],
    [
      "a stored time",
      getRuns("now - first < 10_000")
        .replace("first = 0", "first = performance.now()")
        .replace("Date.now()", "performance.now()"),
    ],
    [
      "a number above 2 ** 20",
      getRuns("now < 1_200_000")
        .replace("last > 100", "last > 12_000")
        .replace("Date.now()", "performance.now()"),
    ],
    ["the counter", getRuns("store.count < 100")],
    ["a budget", getRuns("budget > 0").replace("last = now;", "last = now;\n    budget--;")],
    ["another action's turn", ALTERNATING_RUNS],
  ])("but not where %s ends the runs, whose states it all finds", async (_title, source) => {
    const result = await checkCounted(source, twice);
    const whole = await checkModel(source);
    expect(result).toMatchObject({ status: "success", counter: undefined });
    expect([result.generated, result.distinct]).toEqual([whole.generated, whole.distinct]);
    expect(whole.distinct).toBeGreaterThan(250);
  });

  it("but not where a copy falls further behind the counter", async () => {
    const source = `${STORE}let last = Date.now();
let seen = 0;
${ADD}export const look = () => {
  seen = store.count;
};
`;
    expect((await checkCounted(source)).message).toContain("within 200000 stored values");
  });

  it.each([
    ["in a step of its own", STORE + THROTTLE + ADD],
    ["in each run", COUNTED_RUNS],
  ])("but not where an invariant reads one that goes up %s", async (_title, source) => {
    const model = source + getInvariant("store.count < 6");
    const result = await checkCounted(model);
    expect(result.status).toBe("invariant-violation");
    expect(result.trace).toHaveLength(7);
    expect(result.trace).toEqual((await checkModel(model, { coverage: 1 })).trace);
  });

  it.each([
    ["the looser time first", [0, 100]],
    ["the tighter time first", [100, 0]],
  ])("and finds the failure of a step after it, with %s", async (_title, times) => {
    const steps = times.map(
      (time, index) => `export const read${index} = () => {
  const now = Date.now();
  if (now > ${time}) {
    last = now;
    isSet = true;
  }
};
`,
    );
    const source = `${STORE}let last = 0;
let isSet = false;
let isArmed = false;
${steps.join("")}${ADD}export const arm = () => {
  if (isSet) isArmed = !isArmed;
};
export const fail = () => {
  if (isArmed) throw new Error("armed");
};
`;
    const result = await checkCounted(source);
    expect(result.message).toContain("armed");
    expect(result.trace).toEqual((await checkModel(source, { coverage: 1 })).trace);
  });
});

describe("keeps every state where a run needs each of them", () => {
  it.each<[string, CheckSettings]>([
    ["-continue", { isContinued: true }],
    ["a check for deadlocks", { config: "CHECK_DEADLOCK TRUE" }],
  ])("under %s", async (_title, settings) => {
    const result = await checkModel(THROTTLE + getInvariant("calls <= 1"), {
      ...settings,
    });
    expect(result.message).toContain("within 200000 stored values");
  });

  it("of a TLA+ spec whose own variable has the same fields", async () => {
    const source = `---- MODULE Bounds ----
EXTENDS Integers, Sequences
VARIABLE heap
Bound(limb) == [c |-> [neg |-> FALSE, mag |-> <<limb>>], ns |-> TRUE]
Init == heap = [time |-> [nodes |-> <<1>>, bounds |-> [i \\in 0..1 |-> [j \\in 0..1 |-> Bound(3)]]]]
Next == /\\ heap.time.bounds[0][1].c.mag[1] > 1
        /\\ heap' = [heap EXCEPT !.time.bounds[0][1].c.mag[1] = @ - 1]
====`;
    const result = await check({ source, config: `INIT Init\nNEXT Next\n${NO_DEADLOCK}\n` });
    expect([result.status, result.distinctStates]).toEqual(["success", 3]);
  });
});

const createBound = (units: number, isInclusive: boolean) =>
  createRecord([
    [
      "c",
      createRecord([
        ["mag", createTuple(units === 0 ? [] : [Math.abs(units)])],
        ["neg", units < 0],
      ]),
    ],
    ["ns", isInclusive],
  ]);

const UNBOUNDED = createRecord([["inf", true]]);

const createState = (bound: Value, last = 1, calls: Value = 0): Value[] => [
  createRecord([
    ["calls", calls],
    [
      "time",
      createRecord([
        ["bounds", createTuple([createTuple([bound])])],
        ["last", last],
        ["nodes", createTuple([1, 2])],
      ]),
    ],
  ]),
];

const isCovered = (state: Value[], stored: Value[]) => {
  const cover = createClockCover([stored]);
  cover.add(stored, 0);
  return cover.isCovered(state);
};

describe("covers a state by one with looser bounds and nothing else different", () => {
  it.each<[string, Value, Value]>([
    ["a smaller number", createBound(3, true), createBound(5, true)],
    ["a number below zero", createBound(-5, true), createBound(-3, true)],
    ["the same number, which it excludes", createBound(3, false), createBound(3, true)],
    ["any number, where the other has none", createBound(3, true), UNBOUNDED],
  ])("where its bound is %s", (_title, tighter, looser) => {
    expect(isCovered(createState(tighter), createState(looser))).toBe(true);
    expect(isCovered(createState(looser), createState(tighter))).toBe(false);
  });

  it("still, after a state with a tighter bound is stored", () => {
    const states = [5, 3].map((units) => createState(createBound(units, true)));
    const cover = createClockCover(states);
    for (const [position, state] of states.entries()) cover.add(state, position);
    expect(cover.isCovered(createState(createBound(4, true)))).toBe(true);
    expect(cover.isCovered(createState(createBound(6, true)))).toBe(false);
  });

  it("but not where the last read differs", () => {
    const bound = createBound(3, true);
    expect(isCovered(createState(bound, 1), createState(bound, 2))).toBe(false);
  });

  it("but not where another value differs and the hashes don't", () => {
    const bound = createBound(3, true);
    const found = new Map<number, number>();
    let calls = 0;
    let hash = getStateHash(createState(bound, 1, calls));
    while (!found.has(hash)) {
      found.set(hash, calls);
      calls++;
      hash = getStateHash(createState(bound, 1, calls));
    }
    const other = found.get(hash) ?? 0;
    expect(isCovered(createState(bound, 1, calls), createState(bound, 1, other))).toBe(false);
  });
});

it("sees a new time where the state before it has another time or none", () => {
  const state = createState(createBound(3, true));
  const untimed: Value[] = [createRecord([["calls", 0]])];
  expect(hasNewTime(state, state)).toBe(false);
  expect(hasNewTime(state, createState(createBound(5, true)))).toBe(true);
  expect(hasNewTime(state, untimed)).toBe(true);
  expect(hasNewTime(untimed, state)).toBe(false);
});

const createNumber = (integer: number) =>
  createRecord([
    ["type", "number"],
    [
      "value",
      createRecord([
        ["k", "int"],
        ["i", integer],
      ]),
    ],
  ]);
const createUnknown = (offset: number) =>
  createRecord([
    ["type", "number"],
    ["host", "count"],
    ["by", offset],
  ]);

describe("proves a counter where each queued state covers the one before it", () => {
  it.each([
    ["up to 10,000 of them", 10_000, { kind: "proved", fault: undefined }],
    ["but not more", 10_001, { kind: "unproved" }],
  ])("%s", (_title, count, proof) => {
    const roots = Array.from({ length: count }, (_value, index) => ({
      state: createState(createBound(index + 1, true), 1, createNumber(index)),
      level: 1,
    }));
    const proved = proveCounter(
      { variable: 0, path: ["calls"], step: 1 },
      {
        roots,
        expand: (_states, _levels, position, _isSeen, onSuccessor) => {
          const bound = createBound(position + 1, true);
          onSuccessor({ state: createState(bound, 1, createUnknown(1)), action: undefined });
          return 1;
        },
        isViolated: () => false,
        isDeadlockChecked: true,
        createCover: createClockCover,
      },
    );
    expect(proved).toEqual(proof);
  });
});

const GAPS = [0, 1, 5, 6, 99, 100, 101, 299, 300, 301, 999, 1000, 1001];

const CLOCK_SUM = `let busy = 0;
let turns = 0;
let didWork = false;
export const work = () => {
  const start = performance.now();
  const middle = performance.now();
  busy = middle - start;
  didWork = busy + (performance.now() - middle) > 0;
  turns = (turns + 1) % 3;
};
export const reset = () => {
  if (performance.now() - busy > 100) didWork = false;
};
`;

const BACKWARD_DATE = `let last = 0;
let order = 0;
export const read = () => {
  const now = Date.now();
  order = now < last ? 1 : now - last > 100 ? 2 : 3;
  if (order !== 1) last = now;
};
export const clear = () => {
  last = 0;
  order = 0;
};
`;

const getReached = (source: string, values: string, seed: number) => {
  const random = createRandom(seed);
  const pick = <Item>(items: readonly Item[]) => items[random() % items.length];
  const names = [...source.matchAll(/export const (\w+)/g)].map((match) => match[1]);
  const script = new Script(
    `(() => { ${source.replaceAll("export ", "").replaceAll(": number[]", "")} return { steps: [${names.join(", ")}], show: () => JSON.stringify([${values}]) }; })()`,
  );
  let time = 0;
  const context = createContext({
    performance: {
      now: () => {
        time += pick(GAPS);
        return time;
      },
    },
    Date: {
      now: () => {
        time += pick([1, 1, 1, -1]) * pick(GAPS);
        return time;
      },
    },
  });
  const reached = new Set<string>();
  for (let run = 0; run < 500; run++) {
    time = pick([0, 50, 5000]);
    const model = script.runInContext(context);
    for (let step = 0; step < 8; step++) {
      reached.add(model.show());
      pick<() => void>(model.steps)();
    }
    reached.add(model.show());
  }
  return [...reached].sort();
};

describe("still reaches every value that Node reaches on random timelines", () => {
  it.each([
    ["a throttle", THROTTLE, "calls"],
    ["a rate limiter", LIMITER, "used"],
    ["a step that times itself", TIMED_STEP, "calls, slow"],
    ["a double click", DOUBLE_CLICK, "isDouble"],
    ["a sliding window", SLIDING_WINDOW, "times.length"],
    ["a sum of elapsed times", CLOCK_SUM, "turns, didWork"],
    ["a Date that goes backwards", BACKWARD_DATE, "order"],
  ])("of %s", async (_title, source, values) => {
    const reached = getReached(source, values, 3323);
    expect(reached.length).toBeGreaterThan(1);
    for (const shown of reached) {
      const names = values.split(", ");
      const isShown = JSON.parse(shown)
        .map((value: unknown, index: number) => `${names[index]} === ${JSON.stringify(value)}`)
        .join(" && ");
      const result = await checkModel(source + getInvariant(`!(${isShown})`));
      expect([shown, result.status]).toEqual([shown, "invariant-violation"]);
    }
  });
});

const ELAPSED = `let first = 0;
let second = 0;
let runs = 0;
export const store = () => {
  if (first !== 0) return;
  first = Date.now();
  second = Date.now();
};
export const go = () => {
  if (second - first >= 100) runs = 1 - runs;
};
`;
const NEAR_ELAPSED = `let first = 0;
let second = 0;
let isStored = false;
let runs = 0;
export const store = () => {
  if (isStored) return;
  const start = Date.now();
  const end = Date.now();
  if (end - start >= 100) return;
  first = start;
  second = end;
  isStored = true;
};
export const go = () => {
  if (second - first >= 100) runs = 1 - runs;
};
`;

describe("rules out a deadlock only where one step takes every stored time", () => {
  const settings = { config: "CHECK_DEADLOCK TRUE" };
  const HIDDEN = "tla-ts can't rule out a deadlock, because it can't tell whether";

  it("and stops where a step needs two stored times to be apart", async () => {
    const result = await checkModel(ELAPSED, settings);
    expect([result.status, result.distinct]).toEqual(["error", 5]);
    expect(result.message).toContain(HIDDEN);
  });

  it("but still reports the deadlock of times that are never apart", async () => {
    expect((await checkModel(NEAR_ELAPSED, settings)).status).toBe("deadlock");
  });

  it("but still reports a violation", async () => {
    const result = await checkModel(ELAPSED + getInvariant("runs === 0"), settings);
    expect(result.status).toBe("invariant-violation");
  });

  it("and passes without the check for deadlocks", async () => {
    expect((await checkModel(ELAPSED)).status).toBe("success");
  });

  it("and passes a model whose steps only compare a time", async () => {
    expect((await checkModel(COMPARED_TIME, settings)).status).toBe("success");
  });

  it("and stops where only the proof about a counter steps from a stored time", async () => {
    const source = `let phase = 0;
let first = 0;
let second = 0;
let count = 0;
export const wait = () => {
  if (phase < 5) phase++;
};
export const store = () => {
  if (phase !== 5) return;
  first = Date.now();
  second = Date.now();
  phase = 6;
};
export const go = () => {
  if (phase < 6 || second - first >= 100) count++;
};
`;
    const result = await early.checkModel(source, "default", undefined, undefined, settings);
    expect(result.status).toBe("error");
    expect(result.message).toContain(HIDDEN);
  });

  it("and stops where only the proof about a counter needs a time that is over", async () => {
    const source = `let phase = 0;
let count = 0;
export const wait = () => {
  if (phase < 5) phase++;
};
export const go = () => {
  if (phase < 5 || Date.now() < 1e12) count++;
};
`;
    const result = await early.checkModel(source, "default", undefined, undefined, settings);
    expect(result.status).toBe("error");
    expect(result.message).toContain(HIDDEN);
  });

  it.each([[["-dump", "states"]], [["-dfid", "3"]]])(
    "and passes a TLA+ spec whose own variable has the same fields with %j",
    (args) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "Bounds.tla"),
        `---- MODULE Bounds ----
VARIABLE heap
Init == heap = [time |-> [nodes |-> <<1>>, bounds |-> <<<<1>>>>]]
Next == UNCHANGED heap
====`,
      );
      writeFileSync(join(directory, "Bounds.cfg"), "INIT Init\nNEXT Next\n");
      const result = runCli(directory, [...args, "Bounds.tla"]);
      expect(result.stdout).toContain("No error has been found");
      expect(result.status).toBe(0);
    },
  );

  it.each([[[]], [["-dfid", "8"]]])("from the command line with %j", (args) => {
    const directory = copyFixtures("passing");
    writeFileSync(join(directory, "elapsed.ts"), ELAPSED);
    const stopped = runCli(directory, [
      "-noGenerateSpecTE",
      "-checkDeadlock",
      ...args,
      "elapsed.ts",
    ]);
    expect(stopped.status).toBe(75);
    expect(stopped.stdout + stopped.stderr).toContain(HIDDEN);
    expect(stopped.stdout).not.toContain("No error has been found");
    expect(runCli(directory, ["-noGenerateSpecTE", ...args, "elapsed.ts"]).status).toBe(0);
  });
});

describe("warns once about what keeps every state, when a step stores a time", () => {
  const getNotes = (source: string, args: string[]) => {
    const directory = copyFixtures("passing");
    writeFileSync(join(directory, "step.ts"), source);
    const result = runCli(directory, ["-noGenerateSpecTE", ...args, "step.ts"]);
    expect(result.stdout).toContain("distinct states found, 0 states left on queue.");
    return result.stderr.split("\n").filter((line) => line.includes("keeps every state"));
  };
  const getNote = (keeper: string) =>
    `Warning: ${keeper} keeps every state, so a check that stores a time may not end.`;

  it.each([
    ["-coverage", ["-coverage", "1", "-workers", "1"]],
    ["-coverage", ["-coverage", "1", "-workers", "4"]],
    ["-continue", ["-continue", "-workers", "1"]],
    ["-continue", ["-continue", "-workers", "4"]],
    ["-checkDeadlock", ["-checkDeadlock"]],
    ["-dump", ["-dump", "states"]],
  ])("with %s in %j", (option, args) => {
    expect(getNotes(STORED_TIME, args)).toEqual([getNote(option)]);
  });

  it.each([
    [
      "the property isDone",
      "TLA.fair(run); export const isDone = TLA.eventually(() => runs === 3);",
      "1",
    ],
    [
      "the property alwaysAt12",
      "TLA.always((before: { runs: number }) => before.runs <= runs);",
      "1",
    ],
    [
      "the property alwaysAt12",
      "TLA.always((before: { runs: number }) => before.runs <= runs);",
      "4",
    ],
    [
      "the constraint constraintAt12",
      "TLA.constraint((before: { runs: number }) => before.runs !== 5);",
      "1",
    ],
    ["TLA.view or TLA.symmetric", "TLA.view(() => runs);", "1"],
    ["TLA.view or TLA.symmetric", "export const OrderView = TLA.view(() => runs);", "1"],
    [
      "TLA.view or TLA.symmetric",
      `${PACK_IMPORT}${PACK}export const OrderView = TLA.view(() => runs);`,
      "1",
    ],
    [
      "TLA.view or TLA.symmetric",
      'type User = "u1" | "u2"; TLA.symmetric<User>(); let user: User | null = null; export const pick = (picked: User) => { user = picked; };',
      "1",
    ],
  ])("with %s in %j on %s workers", (keeper, statement, workers) => {
    const source = `import { TLA } from "tla";\n${STORED_TIME}${statement}\n`;
    expect(getNotes(source, ["-workers", workers])).toEqual([getNote(keeper)]);
  });

  it("with the check of a service's calls", () => {
    const directory = copyFixtures("service");
    writeFileSync(
      join(directory, "src/runs.ts"),
      `import { update } from "../store.ts";
let completedAt = 0;
export const complete = async (id: "a") => {
  await update(id, "completed");
  completedAt = Date.now();
};
export const getAge = async () => (completedAt === 0 ? "new" : "old");
`,
    );
    const result = runCli(directory, ["-noGenerateSpecTE", "src"]);
    expect(result.stderr).toContain(getNote("the invariant Linearizable"));
  });

  it("in a check that starts again to compile code that a step creates", () => {
    expect(getNotes(CREATED_CODE, ["-coverage", "1"])).toEqual([getNote("-coverage")]);
  });

  it.each([
    ["nothing keeps the states", STORED_TIME, []],
    ["a step reads a time and stores none", COMPARED_TIME, ["-coverage", "1"]],
    ["only the load reads the clock", LOADED_TIME, ["-coverage", "1"]],
    ["a model reads no clock", NO_TIME, ["-coverage", "1"]],
  ])("but not where %s", (_title, source, args) => {
    expect(getNotes(source, args)).toEqual([]);
  });
});
