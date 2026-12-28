import { beforeAll, describe, expect, it } from "vite-plus/test";
import { createStepEngineHarness, getCounts } from "./step-engine-harness";
import type { EngineResult, Mode } from "./step-engine-harness";

const harness = createStepEngineHarness();
const checkModel = (source: string, mode: Mode) =>
  harness.checkModel(source, mode, undefined, undefined, { config: "CHECK_DEADLOCK FALSE" });

beforeAll(async () => {
  await Promise.all([
    checkModel("export const run = () => {};", "differential"),
    checkModel("export const run = () => {};", "off"),
  ]);
});

const getClockCrossings = (result: EngineResult) =>
  result.crossings
    .map((entry) => entry[0])
    .filter((name) => /^(?:Binary|Relational|Equality)RightThen@/.test(name));

const checkBothEngines = async (source: string) => {
  const native = await checkModel(source, "differential");
  const plain = await checkModel(source, "off");
  expect(getCounts(native)).toEqual(getCounts(plain));
  expect(native.message).toBe(plain.message);
  expect(native.trace).toEqual(plain.trace);
  return native;
};

const getComparison = (read: string, comparison: string) => `let runs = 0;
let last = 0;
export const run = () => {
  const now = ${read};
  if (${comparison}) runs = (runs + 1) % 3;
  last = now;
  return runs;
};
`;

describe("compares times the host's clock gives natively", () => {
  it.each([
    ["Date.now()", "now < last"],
    ["Date.now()", "now > last"],
    ["Date.now()", "now <= last"],
    ["Date.now()", "now >= last"],
    ["Date.now()", "now < 1000 || 5 >= last"],
    ["Date.now()", "now < 0.5"],
    ["performance.now()", "now < last"],
    ["performance.now()", "now > last"],
    ["performance.now()", "now <= last"],
    ["performance.now()", "now > last || now >= 0.5"],
  ])("takes the ways JS.tla takes at %s with %s", async (read, comparison) => {
    const native = await checkBothEngines(getComparison(read, comparison));
    expect(native.status).toBe("success");
    expect(getClockCrossings(native)).toEqual([]);
  });

  it.each([
    [
      "two Date.now() reads",
      `const first = Date.now();
  const second = Date.now();`,
      "first > second",
      "first < second",
      "second > first || first > second",
    ],
    [
      "two performance.now() reads",
      `const first = performance.now();
  const second = performance.now();`,
      "first > second",
      "first < second",
      "second > first || first > second",
    ],
    [
      "a whole millisecond",
      "const now = Date.now();",
      "now > 5.5",
      "now < 5",
      "now > 5 || now < 5",
    ],
  ])(
    "keeps %s equal once neither can be greater",
    async (_name, reads, isGreater, isLess, isApart) => {
      const native = await checkBothEngines(`let order = "";
export const run = () => {
  ${reads}
  if (${isGreater}) order = "greater";
  else if (${isLess}) order = "less";
  else order = ${isApart} ? "apart" : "equal";
};
export const holds = () => order !== "apart";
`);
      expect(native.status).toBe("success");
      expect(getClockCrossings(native)).toEqual([]);
    },
  );

  it("leaves a sum that Node rounds to JS.tla", async () => {
    const native = await checkBothEngines(
      getComparison("performance.now()", "now + 5000 > last + 5000"),
    );
    expect(getClockCrossings(native)).toContain("RelationalRightThen@ESRuntime");
  });

  it.each(["<", ">", "<=", ">="])(
    "leaves performance.now() %s a time between two nanoseconds to JS.tla",
    async (operator) => {
      const native = await checkBothEngines(`let order = "";
export const run = () => {
  const now = performance.now();
  if (now ${operator} 5.001953125) order = now === 5.001953125 ? "equal" : "apart";
};
export const holds = () => order !== "equal";
`);
      expect(native.status).toBe("success");
      expect(getClockCrossings(native)).toContain("RelationalRightThen@ESRuntime");
    },
  );

  it("stops where JS.tla stops after the sixteenth fork", async () => {
    const native = await checkModel(
      `let below = 0;
export const run = () => {
  for (let index = 0; index < 17; index++) if (Date.now() < 0) below = 1;
};
`,
      "differential",
    );
    expect(native.message).toContain("fork more than 16 times");
  });
});

it("joins a Date and a number natively as Node does", async () => {
  const native = await checkBothEngines(`let text = "";
export const run = () => {
  text = new Date(5) + 1;
};
export const holds = () => text === "" || text === ${JSON.stringify(`${new Date(5).toString()}1`)};
`);
  expect(native.status).toBe("success");
});

describe("adds and subtracts times the host's clock gives natively", () => {
  it.each([
    "now - last > 100",
    "1000 - now < 0",
    "last - 5 - now > -20",
    "now - now === 0",
    "now - 9007199254740991 < 0",
    "now + 100 < last",
    "last + (now - last) >= 5",
    "-0 + now > -5",
  ])("gives what JS.tla gives in %s", async (comparison) => {
    const native = await checkBothEngines(getComparison("Date.now()", comparison));
    expect(native.status).toBe("success");
    expect(getClockCrossings(native)).toEqual([]);
  });

  it.each([
    ["-0 - now", "can't read the host's clock"],
    ["now - 0.5", "can't read the host's clock"],
    ["now - undefined", undefined],
    ["now - null", undefined],
    ["performance.now() - performance.now()", undefined],
    ["now + 0.5", "can't read the host's clock"],
    ["now + now", "can't read the host's clock"],
    ["now + ''", "can't read the host's clock"],
    ["new Date(now) + 5", "can't read the host's clock"],
    ["new Date(5) + now", "can't read the host's clock"],
    ["now + undefined", undefined],
  ])("leaves %s to JS.tla", async (sum, message) => {
    const native = await checkBothEngines(getComparison("Date.now()", `${sum} > 100`));
    if (message === undefined) expect(native.status).toBe("success");
    else expect(native.message).toContain(message);
    expect(getClockCrossings(native)).toContain("BinaryRightThen@ESRuntime");
  });
});

describe("compares a time the host's clock gives with a value of another type natively", () => {
  const getCache = (condition: string, expected: string) =>
    `const items = new Map<string, number>();
export const set = (key: "a" | "b") => {
  items.set(key, Date.now() + 1000);
};
export const has = (key: "a" | "b") => {
  const until = items.get(key);
  if ((${condition}) !== ${expected}) throw new Error("wrong");
};
`;

  it.each([
    ["until === undefined", "!items.has(key)"],
    ["until !== undefined", "items.has(key)"],
    ["undefined === until", "!items.has(key)"],
    ["until !== null", "true"],
    ['until === "a"', "false"],
    ["until === items", "false"],
  ])("adds no state and no fork at %s", async (condition, expected) => {
    const native = await checkBothEngines(getCache(condition, expected));
    expect(native.status).toBe("success");
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getCache("true", "true"), "off")));
    expect(getClockCrossings(native)).toEqual([]);
  });

  it.each(["now === last", "now !== 5", "now == last"])(
    "takes the ways JS.tla takes at %s, which it leaves to JS.tla",
    async (comparison) => {
      const native = await checkBothEngines(getComparison("Date.now()", comparison));
      expect(native.status).toBe("success");
      expect(getClockCrossings(native)).toContain("EqualityRightThen@ESRuntime");
    },
  );
});

describe("stores a time the host's clock gives in a Map natively", () => {
  const getBuiltinCrossings = (result: EngineResult) =>
    result.crossings.filter((entry) => entry[0].includes("CallBuiltin@"));

  it("where no key is a time", async () => {
    const native = await checkBothEngines(`const items = new Map<string, number>();
export const set = (key: "a" | "b") => {
  if (items.set(key, Date.now()) !== items) throw new Error("wrong");
};
export const read = (key: "a" | "b") => {
  const time = items.get(key);
  if ((time === undefined) === items.has(key)) throw new Error("wrong");
  if (time !== undefined && time > 1000) items.delete(key);
};
export const holds = () => items.size <= 2;
`);
    expect(native.status).toBe("success");
    expect(getBuiltinCrossings(native)).toEqual([]);
  });

  it.each([
    ["the key is a time", "items.set(Date.now(), Date.now())"],
    ["an earlier key is a time", "items.set(Date.now(), 1);\n  items.set(5, Date.now())"],
    ["the value is random", 'items.set("a", Math.random())'],
    ["Number.isInteger reads the time", 'if (Number.isInteger(Date.now())) items.set("a", 1)'],
  ])("but not where %s", async (_name, statement) => {
    const native = await checkBothEngines(`let count = 0;
export const run = () => {
  const items = new Map<unknown, number>();
  ${statement};
  count = items.size;
};
`);
    expect(getBuiltinCrossings(native)).not.toEqual([]);
  });
});
