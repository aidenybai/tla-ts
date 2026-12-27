import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vite-plus/test";
import { getJsTlaRuntime } from "../../src/compile";
import { parseConfig } from "../../src/config";
import { createFullFormEnvironment } from "../../src/endless-counter";
import { natives } from "../../src/js-tla-native";
import { printDefinition } from "../../src/printer";
import { createCheckEnvironment } from "../../src/search";
import { compileModelToJsTla } from "../../src/typescript/spec/model";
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

const checkFull = (source: string) =>
  early.checkModel(source, "default", undefined, undefined, { maxStoredValues: 100_000 });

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

const TICK = `export const tick = () => {
  count = next(count);
};
`;
const NEXT = "const next = (value: number) => value + 1;\n";
const IS_FINE = "export const isFine = () => true;\n";
const getHelped = (helpers: string, invariant = IS_FINE, start = 0) =>
  `let count = ${start};\n${helpers}${TICK}${invariant}`;
const getHelper = (body: string, start = 0) =>
  getHelped(`const next = (value: number) => ${body};\n`, IS_FINE, start);
const getChecked = (helper: string, invariant: string, start = 0) =>
  getHelped(`${NEXT}${helper}\n`, `export const isFine = () => ${invariant};\n`, start);

describe("proves a counter that goes through a helper of numbers", () => {
  it.each([
    ["adds 1", getHelper("value + 1"), true],
    ["takes 3 away", getHelper("value - 3"), false],
    ["adds the counter on the right", getHelper("2 + value"), true],
    [
      "takes two numbers",
      getHelped("const next = (value: number, by = 2) => value + by;\n").replace(
        "next(count)",
        "next(count, 3)",
      ),
      true,
    ],
    [
      "calls another helper",
      getHelped(
        "const add = (value: number) => value + 1;\nconst next = (value: number) => add(add(value));\n",
      ),
      true,
    ],
    [
      "has a loop that doesn't read the counter",
      getHelper(
        "{\n  let sum = 0;\n  for (let index = 0; index < 3; index++) sum += 1;\n  return value + sum;\n}",
      ),
      true,
    ],
    ["runs beside a mode", `${getHelped(NEXT)}${MODE}`, true],
    [
      "also keeps its argument",
      getHelped(
        "let seen = 0;\nconst next = (value: number) => {\n  seen = value;\n  return value + 1;\n};\n",
      ),
      true,
    ],
    [
      "ignores the counter in an invariant",
      getChecked(
        "const pickFirst = (first: number, _second: number) => first;",
        "pickFirst(1, count) === 1",
      ),
      true,
    ],
    [
      "returns the number whose type an invariant reads",
      getChecked("", 'typeof next(count) === "number"'),
      true,
    ],
  ])("that %s", async (_title, source, isCountingUp) => {
    expect(await checkEarly(source)).toMatchObject({
      status: "success",
      isLowered: true,
      counter: { name: "count", isCountingUp },
    });
  });

  it("after the proof with compact steps fails halfway", async () => {
    const source = `let isOn = false;
export const turn = () => {
  isOn = !isOn;
};
export const isBoolean = () => isOn || !isOn;
${getHelped(NEXT)}`;
    const result = await checkEarly(source);
    expect(result).toMatchObject({
      status: "success",
      isLowered: true,
      counter: { name: "count" },
    });
    const expected = await checkFull(source);
    expect(expected).toMatchObject({ isLowered: false, counter: { name: "count" } });
    expect(getCounts(result)).toEqual(getCounts(expected));
    expect(result.queued).toBe(expected.queued);
  });

  it("and finds a fault that doesn't read the counter", async () => {
    const source = `let mode = 0;
export const turn = (by: 1 | 2) => {
  mode = Math.min(mode + by, 5);
};
export const isLow = () => mode < 5;
${getHelped(NEXT)}`;
    const result = await checkEarly(source);
    const expected = await checkLate(source);
    expect(expected).toMatchObject({ status: "invariant-violation", isLowered: true });
    expect(result).toMatchObject({ status: "invariant-violation", isLowered: true });
    expect(result.trace).toEqual(expected.trace);
    expect(result.message).toBe(expected.message);
  });

  it("and runs no compact step or check on any integer", async () => {
    const source = `let last = 0;
let count = 0;
export const isKept = () => true;
export const keep = () => {
  last = count;
};
${NEXT}${TICK.replace(";", ";\n  last = 0;")}`;
    const getGuard = (name: string): [string, string] => [
      `${name}(a) ==\n  LET n == `,
      `${name}(a) ==\n  LET n == IF IsCount(a[1].count) THEN Assert(FALSE, "tla-ts ran a compact form") ELSE `,
    ];
    for (const name of ["NativeStep2", "NativeStep4", "NativeCheck6"]) {
      const result = await early.checkModel(source, "default", undefined, getGuard(name), {
        isLowerable: true,
        maxStoredValues: 100_000,
      });
      expect(result).toMatchObject({ status: "success", counter: { name: "count" } });
    }
  });
});

const compileSmall = async (source: string) => {
  const compiled = compileModelToJsTla(source, "spec.ts", await getJsTlaRuntime(), {
    isLowerable: true,
    isStrict: true,
  });
  if (compiled.isScript) throw new Error("spec.ts has no model");
  return compiled;
};

describe("finds the full form of every compact step and check", () => {
  it.each([
    ["a counter", getHelped(NEXT), ["tick", "isFine"]],
    [
      "actions and invariants with parameters",
      `${DIGIT}let count = 0;
let last = 0;
export const add = (first: Digit, second: Digit) => {
  count += first;
  last = second;
};
export const reset = (value: boolean) => {
  if (value) last = 0;
};
export const isNumber = (value: Digit) => last + value >= 0;
`,
      ["add", "reset", "isNumber"],
    ],
    [
      "objects, collections and a class",
      `class Store {
  items = new Map<string, number>();
  seen = new Set<number>();
  put(key: string) {
    this.items.set(key, (this.items.get(key) ?? 0) + 1);
    this.seen.add(1);
  }
}
const store = new Store();
export const put = (key: "a" | "b") => {
  store.put(key);
};
export const drop = () => {
  store.items.delete("a");
};
export const isSmall = () => store.seen.size < 2;
export const isKnown = (key: "a" | "b") => (store.items.get(key) ?? 0) >= 0;
`,
      ["put", "drop", "isSmall", "isKnown"],
    ],
  ])("of %s", async (_title, source, names) => {
    const compiled = await compileSmall(source);
    const environment = createCheckEnvironment(
      parseConfig(compiled.config),
      {
        source: compiled.source,
        loadModule: compiled.loadModule,
        natives,
        preparedModules: compiled.preparedModules,
      },
      () => {},
    ).specification.environment;
    const getText = (name: string) => {
      const definition = environment.definitions.get(name);
      return definition === undefined ? "" : printDefinition(definition);
    };
    const fullForm = createFullFormEnvironment(environment);
    for (const name of names) {
      const applied = /ApplyTo@ESRuntime\((\w+@ProgramCode), /.exec(getText(`${name}@ProgramCode`));
      const operator = applied?.[1] ?? "";
      expect(getText(operator)).toContain('"bail"');
      const full = fullForm?.substitutions.get(operator) ?? "";
      expect(getText(operator)).toContain(`THEN ${full}(a)`);
      expect(full).toMatch(/^(?:Step|Check)\d+@ProgramCode$/);
    }
  });
});

describe("through the command line", () => {
  const manyCalls = getHelped(NEXT).replace(
    "() => {\n  count = next(count)",
    TEN_THOUSAND_CALLS.replace("store.count++", "count = next(count)"),
  );
  const proved = "tla-ts stopped because count counts up for ever and nothing reads it.";

  it("proves a counter of a helper with 1 and 4 workers", () => {
    const single = checkCli(`${DIGIT}${manyCalls}`, 1);
    expect(single).toMatchObject({ status: 0, stderr: "" });
    expect(single.stdout).toContain(proved);
    expect(checkCli(`${DIGIT}${manyCalls}`, 4)).toEqual(single);
  });

  it("proves it under a config of the user, whose substitution both searches read", async () => {
    const source = `${DIGIT}${manyCalls}${MODE}export const isLow = () => mode < 2;\n`;
    const config = (await compileSmall(source)).config.replace("INVARIANT isLow\n", "");
    writeFileSync(join(directory, "own.ts"), source);
    const checkOwn = (text: string) => {
      writeFileSync(join(directory, "own.cfg"), text);
      return runCli(directory, ["-strictThrows", "-config", "own.cfg", "own.ts"]);
    };
    expect(checkOwn(config)).toMatchObject({ status: 0, stdout: expect.stringContaining(proved) });
    const replaced = checkOwn(`${config}CONSTANT isMode <- isLow\n`);
    expect(replaced.stdout).toContain("Error: Invariant isMode is violated.");
    expect(replaced.stdout).not.toContain("tla-ts stopped");
  });

  it("proves it for one file of a group and checks the other", () => {
    writeFileSync(join(directory, "first.ts"), `${DIGIT}${manyCalls}`);
    writeFileSync(join(directory, "second.ts"), MODE);
    for (const files of [
      ["first.ts", "second.ts"],
      ["second.ts", "first.ts"],
    ]) {
      const result = runCli(directory, ["-strictThrows", "-shared", ...files]);
      expect(result).toMatchObject({ status: 0, stderr: "" });
      const parts = new Map(
        result.stdout
          .split(/^Checking /m)
          .slice(1)
          .map((part) => [part.split("\n")[0], part]),
      );
      expect(parts.get("first.ts")).toContain(proved);
      expect(parts.get("second.ts")).not.toContain("tla-ts stopped");
      expect(parts.get("second.ts")).toContain("3 distinct states found");
    }
  });
});

describe("changes no result where a helper reads the counter", () => {
  it.each([
    [
      "value < 8 in an invariant",
      getChecked("const isLow = (value: number) => value < 8;", "isLow(count)"),
    ],
    [
      "value === 8 in an invariant",
      getChecked("const isEight = (value: number) => value === 8;", "!isEight(count)"),
    ],
    [
      "Object.is",
      getChecked("const isEight = (value: number) => Object.is(value, 8);", "!isEight(count)"),
    ],
    [
      "String",
      getChecked("const size = (value: number) => String(value).length;", "size(count) < 2"),
    ],
    [
      "Number.isSafeInteger",
      getChecked(
        "const isSafe = (value: number) => Number.isSafeInteger(value);",
        "isSafe(count)",
        9007199254740985,
      ),
    ],
    [
      "typeof a result that isn't always a number",
      getHelped(
        "const next = (value: number) => (value > 7 ? null : value + 1) as number;\n",
        'export const isFine = () => typeof next(count) === "number";\n',
      ),
    ],
    ["a cap", getHelper("(value < 9 ? value + 1 : value)")],
    ["a cap of Math.min", getHelper("Math.min(value + 1, 9)")],
    ["a remainder", getHelper("(value + 1) % 9")],
    ["a mask", getHelper("(value + 1) & 7")],
    ["2^53", getHelper("value + 1", 9007199254740985)],
    ["-2^53", getHelper("value - 1", -9007199254740985)],
    [
      "an invariant that is false only at 2^53",
      getChecked("", "count !== 9007199254740992", 9007199254740985),
    ],
    [
      "a list",
      getHelped(
        "const list = [1, 1, 1, 1, 1, 1, 1, 1];\nconst next = (value: number) => value + list[value];\n",
      ),
    ],
    [
      "a throw at one value",
      getHelper('{\n  if (value === 8) throw new Error("eight");\n  return value + 1;\n}'),
    ],
    [
      "a variable that keeps the argument",
      getHelped(
        "let seen = 0;\nconst next = (value: number) => {\n  seen = value;\n  return value + 1;\n};\n",
        "export const isFine = () => seen < 8;\n",
      ),
    ],
    [
      "a list that takes the argument",
      getHelped(
        "const list: number[] = [];\nconst next = (value: number) => {\n  list.push(value);\n  return value + 1;\n};\n",
        "export const isFine = () => list.length < 8;\n",
      ),
    ],
    [
      "two counters",
      getChecked(
        "let other = 0;\nconst isNear = (left: number, right: number) => left - right < 8;\nexport const step = () => {\n  other = next(other);\n};",
        "isNear(count, other)",
      ),
    ],
    [
      "a second action",
      getChecked(
        "let mode = 0;\nexport const read = () => {\n  mode = next(count) > 8 ? 1 : 0;\n};",
        "mode === 0",
      ),
    ],
  ])("through %s", async (_title, source) => {
    const expected = await checkLate(source);
    expect(expected.isLowered).toBe(true);
    const result = await checkEarly(source);
    expect(result).toMatchObject({ isLowered: true, counter: undefined });
    expect(getCounts(result)).toEqual(getCounts(expected));
    expect(result.queued).toBe(expected.queued);
    expect(result.trace).toEqual(expected.trace);
  });

  it.each([
    ["a comparison", getHelper("(value > 7 ? value + 2 : value + 1)")],
    ["Number.isSafeInteger", getHelper("(Number.isSafeInteger(value) ? value + 1 : 0)")],
    [
      "Object.is",
      getChecked("const isMinus = (value: number) => Object.is(value, -0);", "!isMinus(count)", -8),
    ],
    ["a half", getHelper("value + 0.5")],
    ["Math.floor", getHelper("Math.floor(value) + 1")],
    [
      "a difference with itself",
      getChecked("const zero = (value: number) => value - value;", "zero(count) === 0"),
    ],
    ["a sum that JavaScript rounds", getHelper("value + 9007199254740991")],
    [
      "two counters",
      getHelped(
        `let other = 3;\n${NEXT}`,
        "const isLess = (left: number, right: number) => left < right;\nexport const isFine = () => isLess(count, other);\n",
      ).replace("next(count);", "next(count);\n  other = next(other);"),
    ],
  ])("and counts on where the proof fails on %s", async (_title, source) => {
    expect(await checkEarly(source)).toMatchObject({
      status: "stopped",
      message: expect.stringContaining("within 100000 stored values"),
    });
  });
});
