import { describe, expect, it } from "vite-plus/test";
import { isProvedForLaterTimes } from "../../src/endless-time";
import { createFunction, createRecord, createTuple, type Value } from "../../src/values";
import { createStepEngineHarness } from "./step-engine-harness";

const early = createStepEngineHarness(undefined, undefined, 15);
const first = createStepEngineHarness(undefined, undefined, 1);
const late = createStepEngineHarness();
const SETTINGS = { config: "CHECK_DEADLOCK FALSE", maxStoredValues: 200_000 };
const checkModel = (source: string, harness = early, settings = SETTINGS) =>
  harness.checkModel(source, "default", undefined, undefined, settings);

const getKeepalive = (change = "", clock = "Date.now()") => `let last = 0;
let hits = 0;
export const run = () => {
  const now = ${clock};
  if (now - last < 100) {
    last = now;
    hits = 1;
  }
  ${change}
};
`;
const SESSIONS = `let first = 0;
let second = 0;
let isOpen = true;
let moves = 0;
export const keepFirst = () => {
  const now = Date.now();
  if (isOpen && now - first < 100) {
    first = now;
    moves = 1;
  }
};
export const keepSecond = () => {
  const now = Date.now();
  if (isOpen && now - second < 50) second = now;
};
export const close = () => {
  isOpen = !isOpen;
};
`;
const PAIR = `let start = 0;
let end = 0;
let isFar = false;
export const move = () => {
  const now = Date.now();
  const later = Date.now();
  if (now >= end && now - end < 100 && later >= now && later - now <= 50) {
    start = now;
    end = later;
  }
};
export const compare = () => {
  isFar = end - start > 50;
};
`;
const getCapped = (clock: string, comparison: string) => `let start = 0;
let last = 0;
let isReady = false;
let isFar = false;
export const begin = () => {
  const now = ${clock}.now();
  if (isReady || now < 0 || now >= 1000) return;
  start = now;
  last = now;
  isReady = true;
};
export const run = () => {
  const now = ${clock}.now();
  if (isReady && now >= 0 && now < 1000 && now >= last && now - last < 100) last = now;
};
export const compare = () => {
  isFar = ${comparison};
};
`;
const getInvariant = (condition: string) => `export const holds = () => ${condition};\n`;

describe("ends a check where each step moves a stored time a little later", () => {
  it.each([
    ["of Date.now()", getKeepalive(), "hits <= 1"],
    ["of performance.now()", getKeepalive("", "performance.now()"), "hits <= 1"],
    ["of two sessions", SESSIONS, "moves <= 1"],
    ["of two times that stay close to each other", PAIR, "!isFar"],
    [
      "of a Date whose distance to another has a limit",
      getCapped("Date", "last - start > 1000"),
      "!isFar",
    ],
    [
      "of a Date whose distance stays below a fraction",
      getCapped("Date", "last - start > 1000.3"),
      "!isFar",
    ],
    [
      "of a rounded distance that has a limit",
      getCapped("performance", "last - start > 1001"),
      "!isFar",
    ],
    [
      "of a sum of distances that has a limit",
      getCapped("performance", "last - start + (last - start) > 2100"),
      "!isFar",
    ],
  ])("%s", async (_title, source, condition) => {
    const result = await checkModel(source + getInvariant(condition));
    expect(result.message).toBeUndefined();
    expect([result.status, result.isTimeProved]).toEqual(["success", true]);
  });
});

describe("finds the failure of a time that only many steps reach", () => {
  it.each([
    ["in an invariant that reads another value", "if (last >= 2000) hits = 2;", "hits <= 1"],
    ["in an invariant that reads the time", "", "last < 2000"],
    ["in a throw", "if (last >= 2000) throw new Error();", "hits <= 1"],
  ])("%s", async (_title, change, condition) => {
    const source = getKeepalive(change) + getInvariant(condition);
    const result = await checkModel(source);
    expect(result.status).not.toBe("success");
    expect(result.trace.length).toBeGreaterThan(20);
    expect(result.trace).toEqual((await checkModel(source, late)).trace);
  });
});

it("doesn't pass a failure that the search can't reach", async () => {
  const source = getKeepalive("if (last >= 1e9) hits = 2;") + getInvariant("hits <= 1");
  const result = await checkModel(source);
  expect([result.status, result.isTimeProved]).not.toEqual(["success", true]);
  expect(result.status).not.toBe("success");
});

const NOTED_SETTINGS = { ...SETTINGS, isStrict: false };

it("doesn't say that a function throws at a time that the search can't reach", async () => {
  const source = `let last = 0;
export const run = () => {
  const now = Date.now();
  if (now < 5000 && now - last < 100) last = now;
};
export const expire = () => {
  if (last >= 6000) throw new Error();
};
`;
  const result = await checkModel(source, early, NOTED_SETTINGS);
  expect([result.status, result.isTimeProved]).toEqual(["success", false]);
  expect(result.notes).toEqual([]);
});

it("says that a function throws at a time that only many steps reach", async () => {
  const source = getKeepalive("if (last >= 2000) throw new Error();") + getInvariant("hits <= 1");
  const result = await checkModel(source, early, NOTED_SETTINGS);
  expect([result.status, result.isTimeProved]).toEqual(["success", true]);
  expect(result.notes).toEqual([expect.stringMatching(/run.*: throw$/)]);
});

it("leaves a check alone that ends by itself", async () => {
  const source = `let last = 0;
let count = 0;
export const run = () => {
  const now = Date.now();
  if (now - last < 100 && count < 40) {
    last = now;
    count++;
  }
};
${getInvariant("count <= 40")}`;
  const result = await checkModel(source);
  const whole = await checkModel(source, late);
  expect([result.status, result.isTimeProved]).toEqual(["success", false]);
  expect([result.distinct, result.generated]).toEqual([whole.distinct, whole.generated]);
});

it("leaves a check alone whose stored time grows only once", async () => {
  const source = `let last = 0;
let hits = 0;
export const run = () => {
  const now = Date.now();
  if (now - last < 100 && last < 50) {
    last = now;
    hits = 1;
  }
};
${getInvariant("hits <= 1")}`;
  const result = await checkModel(source, first);
  const whole = await checkModel(source, late);
  expect([result.status, result.isTimeProved]).toEqual(["success", false]);
  expect([result.distinct, result.generated]).toEqual([whole.distinct, whole.generated]);
});

it("leaves a check alone whose stored time only differs between steps", async () => {
  const getStore = (limit: number) => `export const store${limit} = () => {
  const now = Date.now();
  if (phase !== 1 || now >= ${limit}) return;
  last = now;
  phase = 2;
};
`;
  const source = `let last = 0;
let phase = 0;
export const begin = () => {
  if (phase !== 0) return;
  last = Date.now();
  phase = 1;
};
${[100, 200, 300, 400].map(getStore).join("")}${getInvariant("phase <= 2")}`;
  const result = await checkModel(source, first);
  const whole = await checkModel(source, late);
  expect([result.status, result.isTimeProved]).toEqual(["success", false]);
  expect([result.distinct, result.generated]).toEqual([whole.distinct, whole.generated]);
});

it.each([true, false])(
  "finds a failure that another queued state leads to, with the time stored first: %s",
  async (isTimeFirst) => {
    const count = `export const count = () => {
  if (mode !== 1) return;
  steps++;
};
`;
    const keep = getKeepalive().replace("now - last < 100", "mode === 2 && now - last < 100");
    const pick = (mode: number) => `export const pick${mode} = () => {
  if (mode === 0) mode = ${mode};
};
`;
    const source = `let mode = 0;
let steps = 0;
${isTimeFirst ? keep + count + pick(2) + pick(1) : pick(1) + pick(2) + count + keep}${getInvariant("steps < 40")}`;
    const result = await checkModel(source);
    expect([result.status, result.isTimeProved]).toEqual(["invariant-violation", false]);
  },
);

const createLimit = (units: number) =>
  createRecord([
    [
      "c",
      createRecord([
        ["mag", createTuple(units === 0 ? [] : [units])],
        ["neg", false],
      ]),
    ],
    ["ns", true],
  ]);
const createMatrix = (rows: Value[][]) =>
  createFunction(
    rows.map((row, position): [Value, Value] => [
      position,
      createFunction(row.map((limit, column): [Value, Value] => [column, limit])),
    ]),
  );
const createTimedState = (calls: number, units: number): Value[] => {
  const rows = [
    [createLimit(0), createLimit(0)],
    [createLimit(units), createLimit(0)],
  ];
  const node = createRecord([
    ["clock", "date"],
    ["kind", "read"],
  ]);
  return [
    createRecord([
      ["calls", calls],
      [
        "time",
        createRecord([
          ["bounds", createMatrix(rows)],
          ["nodes", createTuple([node])],
        ]),
      ],
    ]),
  ];
};

describe("proves the later times of a search", () => {
  it.each([
    ["of 1,000 states early on", 1000, 1, true],
    ["but not of more", 1001, 1, false],
    ["of 1% of the states", 5000, 500_000, true],
    ["but not of more than that", 5001, 500_000, false],
    ["of 10,000 states late", 10_000, 9_000_000, true],
    ["but never of more", 10_001, 9_000_000, false],
  ])("%s", (_title, count, generated, isProved) => {
    const rootCount = count - 2;
    const proof = isProvedForLaterTimes(
      {
        roots: Array.from({ length: rootCount }, (_value, index) => ({
          state: createTimedState(index, 1),
          level: 1,
        })),
        expand: (_states, _levels, position, _isSeen, onSuccessor) => {
          if (position !== 0 && position !== rootCount) return 0;
          const state = createTimedState(0, position === 0 ? 2 : 3);
          onSuccessor({ state, action: undefined });
          return 1;
        },
        isViolated: () => false,
        isDeadlockChecked: false,
        createCover: undefined,
      },
      generated,
    );
    expect(proof).toBe(isProved);
  });
});

it("keeps searching where a deadlock counts", async () => {
  const result = await checkModel(getKeepalive() + getInvariant("hits <= 1"), early, {
    ...SETTINGS,
    config: "CHECK_DEADLOCK TRUE",
  });
  expect(result.isTimeProved).toBe(false);
});
