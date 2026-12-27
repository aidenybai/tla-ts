import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vite-plus/test";
import { type CheckSettings, createStepEngineHarness, getCounts } from "./step-engine-harness";
import { runCli } from "./typescript-cli-harness";

const early = createStepEngineHarness(1);
const late = createStepEngineHarness();
const checkEarly = (source: string, settings?: CheckSettings) =>
  early.checkModel(source, "default", undefined, undefined, {
    isLowerable: true,
    maxStoredValues: 100_000,
    ...settings,
  });
const checkLate = (source: string) =>
  late.checkModel(source, "default", undefined, undefined, { isLowerable: true });

const directory = mkdtempSync(join(tmpdir(), "tla-ts-lowered-counter-"));
afterAll(() => rmSync(directory, { recursive: true, force: true }));

const checkCli = (source: string, workers: number) => {
  writeFileSync(join(directory, "spec.ts"), source);
  const result = runCli(directory, ["-strictThrows", "-workers", String(workers), "spec.ts"]);
  return {
    status: result.status,
    stderr: result.stderr,
    stdout: result.stdout.replace(/^(?:Running |Starting\.\.\. |Finished |Progress\().*\n/gm, ""),
  };
};

const ADD = `const store = { count: 0 };
export const add = () => {
  store.count++;
};
`;
const MODE = `let mode = 0;
export const turn = () => {
  mode = (mode + 1) % 3;
};
export const isMode = () => mode < 3;
`;
const DIGIT = "type Digit = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;\n";
const TEN_THOUSAND_CALLS =
  "(first: Digit, second: Digit, third: Digit, fourth: Digit) => {\n  store.count++";

describe("proves in a lowered state that nothing reads a counter", () => {
  it.each([
    ["an object's property", `${ADD}export const isFine = () => true;\n`, "store.count", true],
    [
      "a variable beside a mode",
      `let count = 0;\nexport const tick = () => {\n  count++;\n};\n${MODE}`,
      "count",
      true,
    ],
    [
      "a class's field",
      "class Store {\n  count = 0;\n}\nconst store = new Store();\nexport const add = () => {\n  store.count--;\n};\n",
      "store.count",
      false,
    ],
    [
      "a class's private field",
      "class Store {\n  #count = 0;\n  add() {\n    this.#count++;\n  }\n}\nconst store = new Store();\nexport const add = () => {\n  store.add();\n};\n",
      "store.#count",
      true,
    ],
    ["a sum", ADD.replace("store.count++", "store.count += 3"), "store.count", true],
    [
      "a sum with the counter on the right",
      ADD.replace("store.count++", "store.count = 2 + store.count"),
      "store.count",
      true,
    ],
    ["a difference", ADD.replace("store.count++", "store.count -= 2"), "store.count", false],
    ["a number of 2^31", ADD.replace("count: 0", "count: 2147483648"), "store.count", true],
  ])("in %s", async (_title, source, name, isCountingUp) => {
    expect(await checkEarly(source)).toMatchObject({
      status: "success",
      isLowered: true,
      counter: { name, isCountingUp },
    });
  });

  it.each(["store.count", "+store.count", "Number(store.count)", "[store.count].slice()[0]"])(
    "beside a copy that %s makes",
    async (copy) => {
      const source = `${ADD.replace("++;", "++;\n  last = 0;")}let last = 0;
export const keep = () => {
  last = ${copy};
};
`;
      expect(await checkEarly(source)).toMatchObject({
        status: "success",
        isLowered: true,
        counter: { name: "store.count" },
      });
    },
  );

  it("through the command line with 1 and 4 workers", () => {
    const source = `${DIGIT}${ADD.replace("() => {\n  store.count++", TEN_THOUSAND_CALLS)}`;
    for (const members of ["export const isFine = () => true;\n", MODE]) {
      const single = checkCli(`${source}${members}`, 1);
      expect(single).toMatchObject({ status: 0, stderr: "" });
      expect(single.stdout).toContain(
        "tla-ts stopped because store.count counts up for ever and nothing reads it.",
      );
      expect(checkCli(`${source}${members}`, 4)).toEqual(single);
    }
  });
});

const getReader = (read: string) => `const store = { count: 0 };
const table: readonly number[] = [0, 1, 2, 3, 4, 5, 6, 7];
const pick = (list: readonly number[], at: number) => list[at];
export const add = () => {
  store.count++;
};
export const isUnread = () => !(${read});
`;

const READS = [
  ["LRelation", "store.count > 7"],
  ["LStrict", "store.count === 8"],
  ["LStrict", "[store.count].some((value) => value === 8)"],
  ["LLoose", "store.count == 8"],
  ["LTruthy", "(store.count - 8 ? 1 : 0) === 0"],
  ["LNot", "!(store.count - 8)"],
  ["LTypeOf", 'typeof store.count === "number" && store.count === 8'],
  ["LArith", "store.count * 2 === 16"],
  ["LArith", "(store.count & 15) === 8"],
  ["LArith", '`x${store.count}` === "x8"'],
  ["LNegate", "-store.count === -8"],
  ["LPlus", "+store.count === 8"],
  ["LBitwiseNot", "~store.count === -9"],
  ["LTemplate", '`${store.count}` === "8"'],
  ["LText", 'store.count.toFixed(0) === "8"'],
  ["LTest", "/^8$/.test(`${store.count}`)"],
  ["LSplit", '`${store.count},1`.split(",")[0] === "8"'],
  ["LMath", "Math.floor(store.count / 2) === 4"],
  ["LExtreme", "Math.max(store.count, 3) === 8"],
  ["LNumberTest", "Number.isInteger(store.count / 8) && store.count > 0"],
  ["LNumberFunction", "parseInt(`${store.count}`, 10) === 8"],
  ["LClone", "structuredClone({ count: store.count }).count === 8"],
  ["LGet", "{ count: store.count }.count === 8"],
  ["LIndex", "table[store.count] === undefined"],
  ["LRead", "({ 8: 1 } as Record<number, number>)[store.count] === 1"],
  ["LHasOwn", "!Object.hasOwn(table, store.count)"],
  ["LIn", "!(store.count in table)"],
  ["LPutKey", "({ [store.count]: 1 })[8] === 1"],
  ["LObjectKeys", 'Object.keys({ [store.count]: 1 })[0] === "8"'],
  ["LObjectValues", "Object.values({ count: store.count })[0] === 8"],
  ["LObjectEntries", "Object.entries({ count: store.count })[0][1] === 8"],
  ["LFromEntries", "Object.fromEntries([[store.count, 1]])[8] === 1"],
  ["LAssigned", "Object.assign({ count: 0 }, { count: store.count }).count === 8"],
  ["LSlice", "[...table].slice(store.count).length === 0"],
  ["LWith", "table.with(0, store.count)[0] === 8"],
  ["LEvery", "![store.count].every((value) => value < 8)"],
  ["LFilter", "[store.count].filter((value) => value === 8).length === 1"],
  ["LFind", "[store.count].find((value) => value > 7) !== undefined"],
  ["LFindIndex", "[1, store.count].findIndex((value) => value === 8) === 1"],
  ["LMap", "[store.count].map((value) => value - 8)[0] === 0"],
  ["LFlatMap", "[store.count].flatMap((value) => [value, value])[1] === 8"],
  ["LFrom", "Array.from({ length: store.count }, (_value, index) => index).length === 8"],
  ["LReduce", "[store.count, 1].reduce((sum, value) => sum + value, 0) === 9"],
  ["LReduceElements", "[store.count, 1].reduce((sum, value) => sum + value) === 9"],
  ["LSort", "[7, store.count].sort((left, right) => right - left)[0] === 8"],
  [
    "LSortBy",
    "[7, store.count].sort((left, right) => (left < right ? 1 : left > right ? -1 : 0))[0] === 8",
  ],
  ["LMethod", "[8].includes(store.count)"],
  ["LMethod", "[store.count].indexOf(8) === 0"],
  ["LMethod", "[1, store.count].at(-1) === 8"],
  ["LMethod", '[store.count].join() === "8"'],
  ["LMethod", "new Set([8]).has(store.count)"],
  ["LMethod", "new Map([[store.count, 1]]).has(8)"],
  ["LMethod", "new Map([[8, 1]]).get(store.count) === 1"],
  ["LNewSet", "new Set([8, store.count]).size === 1"],
  ["LSetMethod", "new Set([store.count]).isSubsetOf(new Set([8]))"],
  ["LKeys", "[...new Map([[store.count, 1]]).keys()][0] === 8"],
  ["LValues", "[...new Map([[1, store.count]]).values()][0] === 8"],
  ["PlainElement", "pick(table, store.count - 1) === 7"],
];

describe("finds the fault of a lowered invariant that reads the counter", () => {
  it.each(READS)("through %s in %s", async (_operator, read) => {
    const result = await checkEarly(getReader(read));
    expect(result).toMatchObject({ status: "invariant-violation", isLowered: true });
    expect(result.trace).toHaveLength(9);
  });
});

const getKept = (start: string, next: string, last: string, read: string) => `let kept = ${start};
let mode = 0;
export const put = () => {
  kept = ${next};
};
export const turn = () => {
  mode = Math.min(mode + 1, 3);
};
export const putLast = () => {
  if (mode === 3) kept = ${last};
};
export const isUnread = () => !(${read});
`;
const getKeptSet = (read: string) =>
  getKept("new Set<number>([0])", "new Set([1])", "new Set([8])", read);
const getKeptMap = (read: string) =>
  getKept("new Map<number, number>([[0, 1]])", "new Map([[1, 1]])", "new Map([[8, 1]])", read);

describe("finds the fault of a number that a collection keeps from an earlier call", () => {
  it.each([
    ["a Set", getKeptSet("mode > 9")],
    ["a Map", getKeptMap("mode > 9")],
  ])("but proves a number in %s that nothing reads", async (_title, source) => {
    expect(await checkEarly(source)).toMatchObject({
      status: "success",
      isLowered: true,
      counter: { isCountingUp: true },
    });
  });

  it.each([
    "kept.has(8)",
    "[...kept][0] === 8",
    "new Set(kept).has(8)",
    "kept.isSubsetOf(new Set([8]))",
    "kept.isSupersetOf(new Set([8]))",
    "!kept.isDisjointFrom(new Set([8]))",
    "kept.union(new Set([8])).size === 1",
    "kept.intersection(new Set([8])).size === 1",
    "kept.difference(new Set([8])).size === 0",
    "kept.symmetricDifference(new Set([8])).size === 0",
    "new Set([8]).isSubsetOf(kept)",
  ])("which a Set reads in %s", async (read) => {
    const expected = await checkLate(getKeptSet(read));
    expect(expected).toMatchObject({ status: "invariant-violation", isLowered: true });
    const result = await checkEarly(getKeptSet(read));
    expect(getCounts(result)).toEqual(getCounts(expected));
    expect(result.trace).toEqual(expected.trace);
  });

  it.each([
    "kept.has(8)",
    "kept.get(8) === 1",
    "[...kept.keys()][0] === 8",
    "new Map(kept).has(8)",
  ])("which a Map reads in %s", async (read) => {
    const expected = await checkLate(getKeptMap(read));
    expect(expected).toMatchObject({ status: "invariant-violation", isLowered: true });
    const result = await checkEarly(getKeptMap(read));
    expect(getCounts(result)).toEqual(getCounts(expected));
    expect(result.trace).toEqual(expected.trace);
  });
});

const TASKS = "const tasks = [{ id: 0, isDone: false }, { id: 1, isDone: false }];\n";

describe("changes no result of a lowered model that ends", () => {
  it.each([
    [
      "a counter with a limit",
      `${ADD.replace("store.count++", "if (store.count < 200) store.count++")}${MODE}`,
      "success",
    ],
    [
      "an invariant that fails late",
      `${ADD}${MODE}export const isSmall = () => store.count < 50;\n`,
      "invariant-violation",
    ],
    [
      "an index that a call writes",
      `${ADD}const list = [0, 0, 0];\nexport const mark = () => {\n  list[store.count] = 1;\n};\nexport const isClear = () => list[2] === 0;\n`,
      "invariant-violation",
    ],
    [
      "a key that a call deletes",
      `${ADD}const seen: Record<number, number> = { 8: 1 };\nexport const drop = () => {\n  delete seen[store.count];\n};\nexport const isKept = () => Object.keys(seen).length === 1;\n`,
      "invariant-violation",
    ],
    [
      "an element that at finds",
      `${ADD.replace("count: 0", "count: -6")}${TASKS}export const finish = () => {\n  const task = tasks.at(store.count);\n  if (task !== undefined) task.isDone = true;\n};\nexport const isOpen = () => tasks.every((task) => !task.isDone);\n`,
      "invariant-violation",
    ],
    [
      "a value of a Map in a loop",
      'const counts = new Map<string, number>([["a", 0]]);\nexport const add = () => {\n  counts.set("a", (counts.get("a") ?? 0) + 1);\n};\nexport const isSmall = () => {\n  for (const [key, value] of counts) {\n    if (value === 8 && key === "a") return false;\n  }\n  return true;\n};\n',
      "invariant-violation",
    ],
  ])("%s", async (_title, source, status) => {
    const expected = await checkLate(source);
    expect(expected).toMatchObject({ status, isLowered: true });
    const result = await checkEarly(source);
    expect(result).toMatchObject({ isLowered: true, counter: undefined });
    expect(getCounts(result)).toEqual(getCounts(expected));
    expect(result.queued).toBe(expected.queued);
    expect(result.trace).toEqual(expected.trace);
  });

  it("and finds the trace of a fault that doesn't read the counter", async () => {
    const source = `${ADD}let mode = 0;
export const turn = () => {
  mode = Math.min(mode + 1, 3);
};
export const isLow = () => mode < 3;
`;
    const expected = await checkLate(source);
    expect(expected).toMatchObject({ status: "invariant-violation", isLowered: true });
    const result = await checkEarly(source);
    expect(result).toMatchObject({ status: "invariant-violation", isLowered: true });
    expect(result.trace).toEqual(expected.trace);
    expect(result.message).toBe(expected.message);
  });

  it.each([
    ["-continue", { isContinued: true }],
    ["-coverage", { coverage: 1 }],
    ["-dump", { dump: { path: "states" } }],
    ["a constraint", { config: "CONSTRAINT isFine" }],
    ["a property", { config: "PROPERTY isFine" }],
  ])("and starts no proof under %s", async (_title, settings) => {
    const source = `${ADD}export const isFine = () => true;\n`;
    expect(await checkEarly(source, settings)).toMatchObject({
      status: "stopped",
      message: expect.stringContaining("within 100000 stored values"),
    });
  });
});
