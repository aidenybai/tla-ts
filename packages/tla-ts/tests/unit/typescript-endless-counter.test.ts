import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vite-plus/test";
import {
  type CheckSettings,
  createStepEngineHarness,
  getCounts,
  type Mode,
} from "./step-engine-harness";

const early = createStepEngineHarness(1);
const late = createStepEngineHarness();

const MOST_VALUES = 200_000;
const checkEarly = (source: string, mode: Mode = "default", settings?: CheckSettings) =>
  early.checkModel(source, mode, undefined, undefined, {
    maxStoredValues: MOST_VALUES,
    ...settings,
  });
const checkLate = (source: string) => late.checkModel(source, "default");

const OVER_LIMIT = {
  status: "stopped",
  message: expect.stringContaining(`within ${MOST_VALUES} stored values`),
};

const STORE = `class Store {
  count = 0;
}
const store = new Store();
`;
const ADD = `export const add = () => {
  store.count++;
};
`;
const getStart = (start: string, step: string) => `class Store {
  count = ${start};
}
const store = new Store();
export const add = () => {
  store.count${step};
};
`;
const getTimer = (
  delay: string,
) => `${STORE}${ADD}let timer: ReturnType<typeof setTimeout> | undefined;
export const wait = () => {
  timer ??= setTimeout(() => {
    timer = undefined;
  }, ${delay});
};
`;
const getReader = (read: string) => `class Store {
  count = 8;
}
const store = new Store();
${ADD}export const check = () => {
  if (${read}) throw new Error("read");
};
`;

describe("proves that nothing reads a counter", () => {
  it.each([
    ["goes up by 1", "", "store.count++;", true],
    ["goes up by 3", "", "store.count += 3;", true],
    ["goes down by 1", "", "store.count--;", false],
    ["goes down by a sum with a negative number", "", "store.count = -2 + store.count;", false],
    [
      "goes both ways",
      "export const drop = () => {\n  store.count--;\n};\n",
      "store.count++;",
      false,
    ],
    [
      "is set back",
      "export const clear = () => {\n  store.count = 0;\n};\n",
      "store.count++;",
      true,
    ],
    [
      "is copied and stored in the call",
      "class Fiber {\n  id = store.count;\n}\n",
      "const fiber = new Fiber();\n  const box = { ids: [fiber.id] };\n  store.count = fiber.id + 1;\n  if (box === undefined) throw new Error();",
      true,
    ],
  ])("of a number that %s", async (_title, members, step, isCountingUp) => {
    const result = await checkEarly(
      `${STORE}${members}export const add = () => {\n  ${step}\n};\nexport const isStore = () => typeof store.count === "number";\n`,
    );
    expect(result).toMatchObject({
      status: "success",
      counter: { name: "store.count", isCountingUp },
    });
    expect(result.queued).toBeGreaterThan(0);
  });

  it.each([
    ["1073741823", "++", true],
    ["2147483640", "++", true],
    ["2147483647", "++", true],
    ["3000000000", "++", true],
    ["9007199254240988", "++", true],
    ["-1073741823", "--", false],
    ["-3000000000", "--", false],
    ["-3000000000", "++", true],
  ])("of a number that starts at %s and takes %s", async (start, step, isCountingUp) => {
    expect(await checkEarly(getStart(start, step))).toMatchObject({
      status: "success",
      queued: 1,
      counter: { name: "store.count", isCountingUp },
    });
  });

  it("of a number that has passed 2^31 when the proof starts", async () => {
    const source = `${getStart("2147483640", "++;\n  if (turns < 12) turns++")}let turns = 0;\n`;
    const result = await checkEarly(source);
    expect(result).toMatchObject({
      status: "success",
      counter: { name: "store.count", isCountingUp: true },
    });
    expect(result.distinct).toBeGreaterThan(12);
  });

  it("beside a read that doesn't depend on its value", async () => {
    expect(await checkEarly(getReader('typeof store.count === "string"'))).toMatchObject({
      status: "success",
      counter: { name: "store.count", isCountingUp: true },
    });
  });

  it("beside a timer whose delay doesn't depend on it", async () => {
    expect(await checkEarly(getTimer("1"))).toMatchObject({
      status: "success",
      counter: { name: "store.count", isCountingUp: true },
    });
  });

  it("beside a built-in module that the program imports", async () => {
    const source = `import { AsyncLocalStorage } from "node:async_hooks";
${STORE}${ADD}const local = new AsyncLocalStorage<number>();
export const isUnset = () => local.getStore() === undefined;
`;
    expect(await checkEarly(source)).toMatchObject({
      status: "success",
      counter: { name: "store.count", isCountingUp: true },
    });
  });

  it("where a call throws an error that isn't a fault", async () => {
    const source = `${STORE}${ADD}let mode = 0;
export const turn = () => {
  mode = (mode + 1) % 3;
  if (mode === 2) throw new Error("mode 2");
};
`;
    expect(await checkEarly(source, "default", { isStrict: false })).toMatchObject({
      status: "success",
      counter: { name: "store.count", isCountingUp: true },
    });
  });

  it("where a setting takes 7 values, and not where it takes 9", async () => {
    const getRing = (size: number) =>
      `${STORE}${ADD}let mode = 0;
export const turn = () => {
  mode = (mode + 1) % ${size};
};
`;
    const proved = await checkEarly(getRing(7));
    expect(proved).toMatchObject({ status: "success" });
    const stopped = await checkEarly(getRing(9));
    expect(stopped).toMatchObject(OVER_LIMIT);
  });
});

const MODES = `let mode = 0;
export const turn = () => {
  mode++;
  if (mode === 3) throw new Error("mode 3");
};
`;

describe("finds the same fault as a search without a proof", () => {
  it.each([
    [
      "a call that reads it only for its last argument",
      `${STORE}${ADD}export const check = (id: 0 | 1 | 2) => {
  if (id === 2 && store.count === 12) throw new Error("read");
};
`,
    ],
    [
      "a call that reads it only for one pair of arguments",
      `${STORE}${ADD}export const check = (left: 0 | 1 | 2, right: 0 | 1 | 2) => {
  if (left === 2 && right === 2 && store.count === 12) throw new Error("read");
};
`,
    ],
    ["a number that a call waits for", getReader("store.count === 12")],
    [
      "a number past which an invariant is false",
      `${STORE}${ADD}export const isSmall = () => store.count < 5;\n`,
    ],
    [
      "a number at which an invariant throws",
      `${STORE}${ADD}export const isFine = () => {
  if (store.count === 12) throw new Error("twelve");
  return true;
};
`,
    ],
    [
      "a counter that ends, beside a fault that doesn't read it",
      `class Store {
  count = 0;
}
const store = new Store();
export const add = () => {
  if (store.count < 30) store.count++;
};
${MODES}`,
    ],
    [
      "two equal copies of the counter",
      `${STORE}${ADD}const seen: number[] = [];
export const mark = () => {
  if (seen.length < 2) seen.push(store.count);
};
export const check = () => {
  if (seen.length === 2 && seen[0] === seen[1]) throw new Error("equal");
};
`,
    ],
    [
      "two different copies of the counter",
      `${STORE}${ADD}const seen = { first: -1, second: -1 };
export const markFirst = () => {
  seen.first = store.count;
};
export const markSecond = () => {
  seen.second = store.count;
};
export const check = () => {
  if (seen.first !== -1 && seen.second !== -1 && seen.first !== seen.second) throw new Error("different");
};
`,
    ],
    [
      "a number that a Set kept in an earlier call",
      `${STORE}${ADD}const seen = new Set<number>();
export const mark = () => {
  seen.add(store.count);
};
export const check = () => {
  if (seen.has(3)) throw new Error("third");
};
`,
    ],
    [
      "a call with an id that an array holds",
      `${STORE}let live: number[] = [];
export const add = () => {
  store.count++;
  live = [];
};
export const open = () => {
  live = [store.count];
  store.count++;
};
export const close = (id: number) => {
  if (id >= 12 && live.includes(id)) throw new Error("closed");
};
`,
    ],
    [
      "a call with an object that a Set holds",
      `${STORE}interface Item {
  id: number;
}
const live = new Set<Item>();
export const add = () => {
  store.count++;
  live.clear();
};
export const open = () => {
  live.clear();
  live.add({ id: store.count });
  store.count++;
};
export const close = (item: Item) => {
  if (!live.has(item)) return;
  if (item.id === 12) throw new Error("closed");
};
`,
    ],
    [
      "a timer that reads the counter",
      `${STORE}${ADD}export const wait = () => {
  setTimeout(() => {
    if (store.count === 3) throw new Error("late");
  }, 1);
};
`,
    ],
    [
      "a call that throws before another asks for the host's formatting",
      `${STORE}${ADD}let mode = 0;
let text = "";
export const ask = () => {
  if (mode === 3) text = (1234 + mode).toLocaleString("de-DE");
};
export const read = () => {
  if (mode === 4 && store.count === 5) throw new Error("counted");
};
export const turn = () => {
  mode = Math.min(mode + 1, 4);
};
export const watch = () => {
  if (mode === 2) throw new Error("mode 2");
};
`,
    ],
    [
      "a call that throws before another writes a text",
      `${STORE}${ADD}let mode = 0;
export const write = () => {
  if (mode === 3) process.stdout.write("mode " + mode);
};
export const read = () => {
  if (mode === 4 && store.count === 5) throw new Error("counted");
};
export const turn = () => {
  mode = Math.min(mode + 1, 4);
};
export const watch = () => {
  if (mode === 2) throw new Error("mode 2");
};
`,
    ],
    ...[1, 2, 3].map((faultyMode): [string, string] => [
      `a call that reads it only in mode ${faultyMode}`,
      `${STORE}${ADD}let mode = 0;
export const turn = () => {
  mode = Math.min(mode + 1, 3);
};
export const read = () => {
  if (mode === ${faultyMode} && store.count === 5) throw new Error("read");
};
`,
    ]),
    [
      "a call for its last arguments, before a call that reads it in the same state",
      `${STORE}${ADD}let mode = 0;
export const turn = () => {
  mode = Math.min(mode + 1, 3);
};
export const check = (left: 0 | 1, right: 0 | 1) => {
  if (mode === 1 && left === 1 && right === 1) throw new Error("mode 1");
};
export const read = () => {
  if (mode === 1 && store.count === 5) throw new Error("read");
};
`,
    ],
    [
      "two equal copies of the counter",
      `${STORE}let first = -1;
let second = -2;
let isMarking = false;
export const add = () => {
  store.count++;
  first = -1;
  second = -2;
};
export const start = () => {
  isMarking = true;
};
export const mark = () => {
  if (!isMarking) return;
  first = store.count;
  second = store.count;
};
export const check = () => {
  if (first === second) throw new Error("equal");
};
`,
    ],
  ])("on %s", async (_title, source) => {
    const expected = await checkLate(source);
    expect(expected.status).not.toBe("success");
    expect(expected.message ?? "").not.toContain("tla-ts");
    const result = await checkEarly(source);
    expect(getCounts(result)).toEqual(getCounts(expected));
    expect(result.trace).toEqual(expected.trace);
    expect(expected.locations.length).toBeGreaterThan(0);
    expect(result.locations).toEqual(expected.locations);
    expect(result.rankedCount).toBe(expected.rankedCount);
  });
});

describe("finds the same fault in a check that reaches the counter only through an import", () => {
  const directory = mkdtempSync(join(tmpdir(), "tla-ts-counter-"));
  afterAll(() => rmSync(directory, { recursive: true, force: true }));
  writeFileSync(
    join(directory, "store.ts"),
    `${STORE}${ADD}export const isSmall = () => store.count < 12;
export const read = () => {
  if (store.count === 12) throw new Error("twelve");
  return 0;
};
`,
  );

  it.each([
    ["is false", "isSmall"],
    ["throws", "read"],
  ])("that %s", async (_title, check) => {
    const source = `import { add, ${check} } from "./store";
let isOn = false;
export const turn = () => {
  isOn = !isOn;
};
export const step = () => {
  add();
};
export const check = () => ${check}();
`;
    const fileName = join(directory, "main.ts");
    const expected = await late.checkModel(source, "default", fileName);
    expect(expected.trace).toHaveLength(13);
    const result = await early.checkModel(source, "default", fileName, undefined, {
      maxStoredValues: MOST_VALUES,
    });
    expect(getCounts(result)).toEqual(getCounts(expected));
    expect(result.trace).toEqual(expected.trace);
    expect(result.message).toBe(expected.message);
  });
});

describe("finds the same fault where a call may throw an error that isn't one", () => {
  it.each([
    ["store.count === 12", ""],
    ["mode === 3", MODES.replace('throw new Error("mode 3")', "mode = 3")],
  ])("on a TypeError past %s", async (condition, members) => {
    const source = `${STORE}${ADD}${members}const missing: { name: string } | undefined = undefined;
export const show = () => {
  if (${condition}) missing!.name;
  if (store.count === 2) throw new Error("allowed");
};
`;
    const expected = await late.checkModel(source, "default", undefined, undefined, {
      isStrict: false,
    });
    expect(expected.message).toContain("TypeError");
    expect(getCounts(await checkEarly(source, "default", { isStrict: false }))).toEqual(
      getCounts(expected),
    );
  });
});

it.each([
  ["0", []],
  ["0 | 1", [2]],
  ["0 | 1 | 2", [3, 2]],
])(
  "offers a proof's states to 4 workers while two wait, for a mode of %s",
  async (modes, waiting) => {
    const source = `${STORE}${ADD}let mode = 0;
export const turn = (to: ${modes}) => {
  mode = to;
};
`;
    const result = await early.checkModel(source, "default", undefined, undefined, { workers: 4 });
    expect(result).toMatchObject({ status: "success", counter: { name: "store.count" } });
    expect(result.offers.at(-1)).toEqual(waiting);
  },
);

it("finds the same deadlock as a search without a proof", async () => {
  const source = `${STORE}let mode = 0;
export const add = () => {
  if (mode < 2) store.count++;
};
export const turn = () => {
  if (mode < 2) mode++;
};
`;
  const settings = { config: "CHECK_DEADLOCK TRUE" };
  const expected = await late.checkModel(source, "default", undefined, undefined, settings);
  expect(expected.status).toBe("deadlock");
  const result = await checkEarly(source, "default", settings);
  expect(result).toMatchObject({ status: "deadlock", trace: expected.trace });
});

describe("where the text of a thrown error holds the counter", () => {
  const SHOW = "export const show = () => {\n  throw new Error(`count ${store.count}`);\n};\n";
  const checkDefault = (harness: typeof early, source: string, settings?: CheckSettings) =>
    harness.checkModel(source, "default", undefined, undefined, { isStrict: false, ...settings });

  it("stops a proof where nothing catches the error", async () => {
    const source = `${STORE}${ADD}export const show = (isShown: boolean) => {
  if (isShown) throw new Error(\`count ${"${store.count}"}\`);
};
`;
    const ended = await checkDefault(
      late,
      source.replace("store.count++", "if (store.count < 3) store.count++"),
    );
    expect(ended).toMatchObject({ status: "success", distinct: 4, message: undefined });
    expect(await checkDefault(early, source, { maxStoredValues: MOST_VALUES })).toMatchObject(
      OVER_LIMIT,
    );
  });

  it.each<[string, string, boolean, string]>([
    [
      "a catch that reads the message",
      `const missing: { name: string } | undefined = undefined;
export const check = () => {
  try {
    show();
  } catch (error) {
    if ((error as Error).message === "count 3") missing!.name;
  }
};
`,
      false,
      "TypeError",
    ],
    [
      "an error that is a fault",
      `let mode = 0;
export const turn = () => {
  mode++;
  if (mode === 3) throw new Error("turned at " + store.count);
};
`,
      true,
      "turned at 0",
    ],
  ])("finds the same fault past %s", async (_title, members, isStrict, message) => {
    const source = `${STORE}${ADD}${isStrict ? "" : SHOW}${members}`;
    const expected = await checkDefault(late, source, { isStrict });
    expect(expected.message).toContain(message);
    const result = await checkDefault(early, source, { isStrict });
    expect(getCounts(result)).toEqual(getCounts(expected));
    expect(result.trace).toEqual(expected.trace);
    expect(result.locations).toEqual(expected.locations);
  });

  it("stops a proof where a catch keeps the message", async () => {
    const source = `${STORE}${SHOW}let last = "";
export const add = () => {
  store.count++;
  last = "";
};
export const keep = () => {
  try {
    show();
  } catch (error) {
    last = (error as Error).message;
  }
};
`;
    const result = await checkDefault(early, source, { maxStoredValues: MOST_VALUES });
    expect(result).toMatchObject(OVER_LIMIT);
  });
});

describe("replays a fault that doesn't read the counter with real numbers", () => {
  it.each([
    ["in a call", `${STORE}${ADD}${MODES}`],
    [
      "in an invariant",
      `${STORE}${ADD}let mode = 0;
export const turn = () => {
  mode = Math.min(mode + 1, 3);
};
export const isLow = () => mode < 3;
`,
    ],
    [
      "in a call that needs a step of the counter first",
      `${STORE}let mode = 0;
export const add = () => {
  store.count++;
  if (mode === 1) mode = 2;
};
export const turn = () => {
  if (mode === 0) mode = 1;
  if (mode === 2) throw new Error("turned");
};
`,
    ],
  ])("%s", async (_title, source) => {
    const expected = await checkLate(source);
    expect(expected.trace.length).toBeGreaterThan(2);
    const result = await checkEarly(source);
    expect(result).toMatchObject({
      status: expected.status,
      message: expected.message,
      trace: expected.trace,
      counter: undefined,
    });
  });
});

const READS = [
  "store.count > 9",
  "store.count === 10",
  "store.count !== 8 && store.count !== 9",
  "String(10) == (store.count as unknown)",
  "Object.is(store.count, 10)",
  "!(store.count - 10)",
  "store.count * 2 === 20",
  "store.count % 10 === 0",
  "10 - store.count === 0",
  "-store.count === -10",
  "~~store.count === 10",
  "(store.count | 0) === 10",
  "+store.count === 10",
  "store.count / 2 === 5",
  "store.count + 0.5 === 10.5",
  "`${store.count}`.length === 2",
  '(store.count + "").length === 2',
  "String(store.count).length === 2",
  "store.count.toString().length === 2",
  "store.count.toFixed(0).length === 2",
  "JSON.stringify({ count: store.count }).length === 12",
  "[store.count, 1].join().length === 4",
  "({ [store.count]: 1 })[10] === 1",
  '"0123456789x"[store.count] === "x"',
  "[store.count].includes(10)",
  "[store.count].indexOf(10) === 0",
  "new Set([store.count]).has(10)",
  "new Map([[store.count, 1]]).get(10) === 1",
  "new Array(store.count).length === 10",
  "new Uint8Array([store.count])[0] === 10",
  "Uint8Array.of(store.count)[0] === 10",
  "[store.count, 9].sort((left, right) => left - right)[0] === 9",
  "[store.count, 5].sort()[0] === store.count",
  "[store.count, 9.5].toSorted((left, right) => left - right)[0] === 9.5",
  "Math.max(store.count, 9) === 10",
  "Number.isInteger(store.count / 10)",
  "Number(store.count) === 10",
  "BigInt(store.count) === 10n",
  "parseInt(store.count as unknown as string) === 10",
  '"x".repeat(store.count).length === 10',
  "String.fromCharCode(store.count) === '\\n'",
  "new Date(store.count).getTime() === 10",
  "new Error(store.count as unknown as string).message.length === 2",
  "Array.from({ length: store.count }).length === 10",
  "[1, 2, 3].at(store.count - 10) === 1",
  "new Response(null, { status: store.count + 200 }).status === 210",
  "structuredClone(store).count === 10",
  "((value: number): value is 10 => value === 10)(store.count)",
  "((value: number) => { switch (value) { case 10: return true; default: return false; } })(store.count)",
  '(Object.defineProperty(() => 0, "length", { value: store.count }).bind(null) as () => 0).length === 10',
  '(() => { try { return Reflect.set(new Proxy(Object.freeze({ id: 10 }), { set: () => true }), "id", store.count); } catch { return false; } })()',
  "(() => { try { return Object.create(new Proxy(Object.freeze({ id: 10 }), { get: () => store.count })).id > 0; } catch { return false; } })()",
];

describe.each(["on", "off"] as const)(
  "stops a proof at each read, with native steps %s",
  (mode) => {
    it.each(READS)("%s", async (read) => {
      const source = getReader(read);
      const expected = await checkLate(source);
      expect(expected.message).toContain('"read"');
      expect(getCounts(await checkEarly(source, mode))).toEqual(getCounts(expected));
    });
  },
);

const TYPED = getReader("getTyped() === undefined");
const FEW = "8 | 9 | 10 | 11";
const checkTyped = (harness: typeof early, source: string, mode: Mode) =>
  harness.checkModel(source, mode, undefined, undefined, {
    isTypeChecked: true,
    maxStoredValues: MOST_VALUES,
  });

describe.each(["on", "off"] as const)(
  "checks written types as a search without a proof does, with native steps %s",
  (mode) => {
    it.each([
      ["a returned number", `const getTyped = (): ${FEW} => store.count as any;\n`],
      ["a returned object", `const getTyped = (): { count: ${FEW} } => store as any;\n`],
      ["a returned array", `const getTyped = (): (${FEW})[] => [store.count as any];\n`],
      [
        "an argument",
        `const take = (id: ${FEW}) => id;\nconst getTyped = () => take(store.count as any);\n`,
      ],
      ["a cast", `const getTyped = () => store.count as ${FEW};\n`],
    ])("finds the first number outside the type of %s", async (_title, members) => {
      const expected = await checkTyped(late, `${TYPED}${members}`, mode);
      expect(expected.message).toContain("12");
      expect(expected.trace).toHaveLength(5);
      const result = await checkTyped(early, `${TYPED}${members}`, mode);
      expect(getCounts(result)).toEqual(getCounts(expected));
      expect(result.trace).toEqual(expected.trace);
      expect(result.message).toBe(expected.message);
    });

    it("finds a wrong type that isn't the counter's", async () => {
      const source = `${STORE}${ADD}const getName = (value: any): string => value;
let mode = 0;
export const turn = () => {
  mode = Math.min(mode + 1, 4);
  if (mode === 3) getName(undefined);
};
`;
      const expected = await checkTyped(late, source, mode);
      expect(expected.message).toContain("outside its return type string");
      const result = await checkTyped(early, source, mode);
      expect(result).toMatchObject({
        status: expected.status,
        message: expected.message,
        trace: expected.trace,
        counter: undefined,
      });
    });

    it.each([
      ["a number", "const getTyped = (): number => store.count;\n"],
      ["an object with a number", "const getTyped = (): { count: number } => store;\n"],
      [
        "a branded number",
        'type Id = number & { readonly brand: "Id" };\nconst getTyped = (): Id => store.count as Id;\n',
      ],
      [
        "a type guard's answer",
        'const isId = (id: unknown): id is number => typeof id === "number";\nconst getTyped = () => isId(store.count);\n',
      ],
    ])("proves that nothing reads the counter past %s", async (_title, members) => {
      expect(await checkTyped(early, `${TYPED}${members}`, mode)).toMatchObject({
        status: "success",
        counter: { name: "store.count", isCountingUp: true },
      });
    });
  },
);

const VALUES = [
  "store.count > 9",
  "store.count === 10",
  "Object.is(store.count, 10)",
  "!store.count",
  "store.count * 2",
  "store.count % 10",
  "store.count / 2",
  "store.count ** 2",
  "store.count + 0.5",
  "store.count - 0.5",
  "10 - store.count",
  "-store.count",
  "~store.count",
  "store.count | 0",
  "+store.count",
  "store.count + store.count",
  "`${store.count}`",
  'store.count + ""',
  "String(store.count)",
  "store.count.toString()",
  "store.count.toFixed(0)",
  "JSON.stringify(store)",
  "({ [store.count]: 1 })",
  '"0123456789"[store.count]',
  "[store.count].slice()",
  "[store.count].includes(10)",
  "[store.count, 9].sort()",
  "new Uint8Array([store.count])",
  "Math.max(store.count, 9)",
  "Number(store.count)",
  "Number.isInteger(store.count)",
  "BigInt(store.count)",
  "parseInt(store.count as unknown as string)",
  '"x".repeat(store.count)',
  "String.fromCharCode(store.count)",
  "new Date(store.count)",
  "new Error(store.count as unknown as string)",
  "new Array(store.count)",
];
const getKeeper = (value: string) => `${STORE}let last: unknown = 0;
export const add = () => {
  store.count++;
  last = 0;
};
export const keep = () => {
  last = ${value};
};
`;

describe.each(["on", "off"] as const)(
  "stops a proof that only keeps a value made from the counter, with native steps %s",
  (mode) => {
    it.each(["store.count", "store.count + 2", "store.count - 2", "2 + store.count"])(
      "but not for %s",
      async (value) => {
        expect(await checkEarly(getKeeper(value), mode)).toMatchObject({ status: "success" });
      },
    );

    it.each(VALUES)("%s", async (value) => {
      const result = await checkEarly(getKeeper(value), mode);
      expect(result).toMatchObject(OVER_LIMIT);
    });

    it("but not where a call counts up and down again beside a copy", async () => {
      const source = `${getKeeper("store.count")}export const pulse = () => {
  store.count++;
  store.count--;
};
`;
      expect(await checkEarly(source, mode)).toMatchObject({ status: "success" });
    });

    it("where a copy counted down makes a ninth state", async () => {
      const source = `${getKeeper("store.count + 1")}export const lift = (by: 2 | 3) => {
  last = store.count + by;
};
export const drop = () => {
  let copy = store.count;
  copy--;
  last = copy;
};
`;
      expect(await checkEarly(source, mode)).toMatchObject(OVER_LIMIT);
      const repeated = source.replace("copy--", "copy++");
      expect(await checkEarly(repeated, mode)).toMatchObject({ status: "success" });
    });

    it("where a copy falls ever further behind", async () => {
      const source = `${getKeeper("store.count")}export const skip = () => {
  store.count++;
};
`;
      const result = await checkEarly(source, mode);
      expect(result).toMatchObject(OVER_LIMIT);
    });
  },
);

const COMPARISONS = [
  "copy === store.count",
  "!(copy !== store.count)",
  "copy == store.count",
  "!(copy != store.count)",
  "copy <= store.count",
  "copy >= store.count",
  "!(copy < store.count)",
  "!(copy > store.count)",
  "copy - store.count === 0",
  "Object.is(copy, store.count)",
  "((value: number) => { switch (value) { case store.count: return true; default: return false; } })(copy)",
  "[copy].includes(store.count)",
  "[copy].indexOf(store.count) === 0",
  "[copy].lastIndexOf(store.count) === 0",
  "new Set([copy]).has(store.count)",
  "new Set([copy, store.count]).size === 1",
  "new Map([[copy, true]]).get(store.count) === true",
  "Map.groupBy([copy, store.count], (value) => value).size === 1",
  "store.count in { [copy]: true }",
  "Reflect.defineProperty(Object.freeze({ id: copy }), 'id', { value: store.count })",
  "Reflect.set(new Proxy(Object.freeze({ id: copy }), { set: () => true }), 'id', store.count)",
];
const getComparer = (comparison: string) => `${STORE}${ADD}export const check = () => {
  const copy = store.count + 1 - 1;
  if (!(${comparison})) throw new Error("different");
};
`;

describe.each(["on", "off"] as const)(
  "stops a proof that compares two equal copies of the counter, with native steps %s",
  (mode) => {
    it("but not for a copy that nothing compares", async () => {
      const result = await checkEarly(getComparer("copy !== undefined"), mode);
      expect(result).toMatchObject({ status: "success", counter: { name: "store.count" } });
    });

    it.each(COMPARISONS)("%s", async (comparison) => {
      expect(await checkEarly(getComparer(comparison), mode)).toMatchObject(OVER_LIMIT);
    });
  },
);

const getRounded = (start: string, step: string) => `class Store {
  count = ${start};
}
const store = new Store();
export const add = () => {
  store.count += ${step};
};
export const isExact = () => store.count + 1 - 1 === store.count;
`;

describe.each(["on", "off"] as const)(
  "takes only an integer as the counter, with native steps %s",
  (mode) => {
    it.each(["0.5", "-0", "NaN", "Infinity", "-Infinity"])(
      "and not %s, before or after the change",
      async (value) => {
        const getSwitch = (start: string, end: string) => `class Store {
  count = ${start};
}
const store = new Store();
export const set = () => {
  store.count = ${end};
};
`;
        const ended = { status: "success", distinct: 2, queued: 0, counter: undefined };
        expect(await checkEarly(getSwitch(value, "1"), mode)).toMatchObject(ended);
        expect(await checkEarly(getSwitch("1", value), mode)).toMatchObject(ended);
      },
    );

    it.each([
      ["from", "0.5", "1"],
      ["to", "1", "0.5"],
    ])("and proves the counter beside a number that changes %s 0.5", async (_title, start, end) => {
      const source = `${STORE}let ratio = ${start};
export const set = () => {
  ratio = ${end};
};
${ADD}`;
      expect(await checkEarly(source, mode)).toMatchObject({
        status: "success",
        counter: { name: "store.count" },
      });
    });
  },
);

describe("tries another number after the proof of one fails", () => {
  const turn = `let mode = 0;
export const turn = () => {
  mode = (mode + 1) % 3;
};
`;
  const mark = `let marks = 0;
export const mark = () => {
  marks = 1;
};
export const unmark = () => {
  marks = 0;
};
export const add = () => {
  if (marks === 0) store.count++;
};
`;
  const switches = [0, 1, 2, 3, 4, 5, 6].map((index) => `switch${index}`);
  const toggles = switches.map(
    (name) => `let ${name} = 0;
export const toggle_${name} = () => {
  if (getOn() === ${name}) ${name} = 1 - ${name};
};
`,
  );
  const star = `const getOn = () => ${switches.join(" + ")};
${toggles.join("")}export const add = () => {
  if (getOn() === 0) store.count++;
};
`;
  const start = `let phase = 0;
export const add = () => {
  if (phase < 20) phase++;
  else store.count++;
};
`;
  it.each([
    ["a setting that an earlier call changes", STORE + turn + ADD],
    ["a setting that a later call changes", STORE + ADD + turn],
    ["a mark that changes before the counter in each state", STORE + mark],
    ["seven switches that change before the counter in each state", STORE + star],
    ["a phase that changes 20 times before the counter", STORE + start],
  ])("beside %s", async (_title, source) => {
    expect(await checkEarly(source)).toMatchObject({
      status: "success",
      counter: { name: "store.count", isCountingUp: true },
    });
  });

  it("at the same state, so the order of the calls changes no count", async () => {
    const turnFirst = await checkEarly(STORE + turn + ADD);
    const addFirst = await checkEarly(STORE + ADD + turn);
    expect(getCounts(turnFirst)).toEqual(getCounts(addFirst));
  });

  it("and finds a fault that doesn't read the counter", async () => {
    const source = `${STORE}${turn}${ADD}export const fail = () => {
  if (mode === 2) throw new Error("mode 2");
};
`;
    const result = await checkEarly(source);
    const expected = await checkLate(source);
    expect(result.message).toContain("mode 2");
    expect(result.trace).toEqual(expected.trace);
    expect(result.locations).toEqual(expected.locations);
  });
});

describe("beside a function that takes 2,048 combinations of arguments", () => {
  const flags = Array.from({ length: 11 }, (_value, index) => `flag${index}`);
  const parameters = flags.map((flag) => `${flag}: boolean`).join(", ");

  it("gives up a proof without calling the function with each combination", async () => {
    const source = `${STORE}let mode = 0;
export const turn = () => {
  mode++;
};
export const add = (${parameters}) => {
  store.count++;
};
export const holds = () => mode < 2;
`;
    const result = await checkEarly(source);
    expect(result).toMatchObject({ status: "invariant-violation" });
    const calls = result.entries.reduce((total, entry) => total + entry[1], 0);
    expect(calls).toBeLessThan(50_000);
  });

  it("finds a fault that only one combination reaches", async () => {
    const source = `${STORE}let mode = 0;
export const add = (${parameters}) => {
  store.count++;
  if (${flags.map((flag, index) => (index % 2 === 0 ? flag : `!${flag}`)).join(" && ")}) mode = 1;
};
export const holds = () => mode === 0;
`;
    const result = await checkEarly(source);
    expect(result).toMatchObject({ status: "invariant-violation" });
  });
});

describe("a law beside a proof that fails", () => {
  it.each([
    ["a comparison of the counter that no state meets", "store.count === 7", []],
    ["a text of the counter that no state meets", "String(store.count) === '7'", []],
    ["a key of the counter that no state meets", "new Set([7]).has(store.count)", []],
    ["a comparison that the last states meet", "store.count === 2", ["spec.ts:law"]],
  ])("is met only by a real state, in %s", async (_title, assumption, metLaws) => {
    const source = `import { TLA } from "tla";
${STORE}let stage: "a" | "b" | "c" | "d" = "a";
export const pick = (next: "a" | "b" | "c" | "d") => {
  stage = next;
};
export const law = TLA.forall((value: 0 | 1) => {
  TLA.assume(${assumption});
  return value < 2;
});
export const add = () => {
  if (stage === "a" && store.count < 2) store.count++;
};
`;
    expect(await checkEarly(source)).toMatchObject({ status: "success", distinct: 12, metLaws });
  });
});

describe("doesn't start or finish a proof", () => {
  it("where ++ stops changing the number", async () => {
    expect(await checkEarly(getStart("9007199254740989", "++"))).toMatchObject({
      status: "success",
      distinct: 4,
      queued: 0,
      counter: undefined,
    });
  });

  it("where a number comes within 500,000 of 2^53", async () => {
    expect(await checkEarly(getStart("9007199254240990", "++"))).toMatchObject(OVER_LIMIT);
  });

  it.each([
    ["a fraction that passes 4096", "4056.1", "1", 40],
    ["a number that passes 2^53 by 1", "2 ** 53 - 40", "1", 41],
    ["a number that passes 2^53 by 2^30", "2 ** 53 - 2 ** 34", "2 ** 30", 17],
  ])("where adding rounds %s", async (_title, start, step, length) => {
    const source = getRounded(start, step);
    const expected = await checkLate(source);
    expect(expected).toMatchObject({ status: "invariant-violation" });
    expect(expected.trace).toHaveLength(length);
    expect(getCounts(await checkEarly(source))).toEqual(getCounts(expected));
  });

  it.each([
    ["0", "2 ** 29"],
    ["0", "2 ** 30"],
    ["2 ** 53 - 600_000", "1"],
  ])("where a number that starts at %s will pass 2^53 in steps of %s", async (start, step) => {
    expect(await checkEarly(getRounded(start, step))).toMatchObject(OVER_LIMIT);
  });

  it.each([
    ["store.count.toString()", "string"],
    ["String(store.count)", "string"],
    ["JSON.stringify(store.count)", "string"],
    ["[store.count].join()", "string"],
  ])("where a call only returns %s", async (text, type) => {
    const source = `${STORE}${ADD}export const show = (): ${type} => ${text};\n`;
    expect(await checkEarly(source)).toMatchObject(OVER_LIMIT);
  });

  it("where the number is a timer's delay", async () => {
    expect(await checkEarly(getTimer("store.count"))).toMatchObject(OVER_LIMIT);
  });

  const CHECKED = `${STORE}${ADD}export const isStore = () => typeof store === "object";
`;

  it.each<[string, CheckSettings]>([
    ["a constraint", { config: "CONSTRAINT isStore" }],
    ["an action constraint", { config: "ACTION_CONSTRAINT isStore" }],
    ["a postcondition", { config: "POSTCONDITION isStore" }],
    ["a property", { config: "PROPERTY isStore" }],
    ["a possible condition", { config: "_POSSIBLE isStore" }],
    ["a periodic condition", { config: "_PERIODIC isStore" }],
    ["-inv", { runtimeInvariants: [{ name: "TRUE", module: undefined, failure: undefined }] }],
    ["-continue", { isContinued: true }],
    ["-coverage", { coverage: 1 }],
    ["-dump", { dump: { path: "states" } }],
  ])("under %s", async (_title, settings) => {
    expect(await checkEarly(CHECKED, "default", settings)).toMatchObject(OVER_LIMIT);
  });

  it("under a view of the number", async () => {
    const source = `import { TLA } from "tla";\n${STORE}${ADD}export const getCount = TLA.view(() => store.count);\n`;
    expect(await checkEarly(source)).toMatchObject(OVER_LIMIT);
  });

  it("under a view, which ends the search", async () => {
    const result = await checkEarly(CHECKED, "default", { config: "VIEW isStore" });
    expect(result).toMatchObject({ status: "success", distinct: 1, queued: 0, counter: undefined });
  });

  it("where a BigInt counts", async () => {
    const source =
      "class Store {\n  count = 0n;\n}\nconst store = new Store();\nexport const add = () => {\n  store.count++;\n};\n";
    expect(await checkEarly(source)).toMatchObject(OVER_LIMIT);
  });

  it("where two numbers count", async () => {
    const source =
      "class Store {\n  count = 0;\n  total = 0;\n}\nconst store = new Store();\nexport const add = () => {\n  store.count++;\n  store.total += 2;\n};\n";
    expect(await checkEarly(source)).toMatchObject(OVER_LIMIT);
  });
});

describe("where a call returns a template literal of the counter", () => {
  const TEXT = "`#${store.count++}`";
  const NAME = `const getName = () => ${TEXT};\n`;
  const MODE = `let mode = "odd";
export const turn = () => {
  mode = mode === "odd" ? "even" : "odd";
};
`;

  describe.each<Mode>(["default", "off"])("with the step engine %s", (mode) => {
    it.each([
      ["an arrow function's body", `export const add = () => ${TEXT};\n`],
      [
        "a branch of what it returns",
        `let isNamed = false;
export const add = () => {
  return isNamed ? "named" : (${TEXT});
};
`,
      ],
      [
        "a text that a later part of the template follows",
        `${MODE}export const add = () => \`#\${store.count++}-\${mode}\`;\n`,
      ],
      [
        "a return that a finally block follows",
        `${MODE}export const add = () => {
  try {
    return ${TEXT};
  } finally {
    if (mode === "") mode = "odd";
  }
};
`,
      ],
      [
        "a return that a finally block replaces",
        `${MODE}export const add = () => {
  try {
    return ${TEXT};
  } finally {
    if (mode === "odd") return mode;
  }
};
`,
      ],
      [
        "a function that nothing reads the result of",
        "export const add = () => {\n  store.count++;\n};\nexport const getName = (): string => `#${store.count}`;\n",
      ],
      [
        "a copy of the counter",
        "export const add = () => {\n  const id = store.count++;\n  return `#${id}`;\n};\n",
      ],
    ])("proves it in %s", async (_title, members) => {
      expect(await checkEarly(`${STORE}${members}`, mode)).toMatchObject({
        status: "success",
        counter: { name: "store.count", isCountingUp: true },
      });
    });

    it.each([
      [
        "a check",
        'const getName = () => `#${store.count}`;\nexport const isNamed = () => getName().startsWith("#");\n',
      ],
      [
        "a view",
        'import { TLA } from "tla";\nexport const getName = TLA.view(() => `#${store.count}`);\n',
      ],
      [
        "a guard",
        "const getNames = () => new Set([`#${store.count}`]);\nlet isPicked = false;\nexport const pick = (name: string) => {\n  if (!getNames().has(name)) return;\n  isPicked = !isPicked;\n};\n",
      ],
    ])("stops where %s reads it", async (_title, members) => {
      expect(await checkEarly(`${STORE}${ADD}${members}`, mode)).toMatchObject(OVER_LIMIT);
    });

    it.each(["string", "`#${number}`"])(
      "stops where a check of the type %s reads it",
      async (type) => {
        const source = `${STORE}${ADD}export const getName = (): ${type} => \`#\${store.count}\`;\n`;
        expect(await checkEarly(source, mode, { isTypeChecked: true })).toMatchObject(OVER_LIMIT);
      },
    );

    it.each([
      ["a variable", 'let last = "";', "last = TEXT;"],
      ["an object", 'const last = { name: "" };', "last.name = TEXT;"],
      ["an array", "const last: string[] = [];", "last[0] = TEXT;"],
      ["a closure", 'let last = () => "";', "const text = TEXT;\n  last = () => text;"],
      [
        "a Map's key",
        "const last = new Map<string, number>();",
        "last.clear();\n  last.set(TEXT, 1);",
      ],
    ])("stops where %s keeps it", async (_title, last, step) => {
      for (const text of [TEXT, "getName()"]) {
        const source = `${STORE}${text === TEXT ? "" : NAME}${last}
export const add = () => {
  ${step.replace("TEXT", text)}
};
`;
        expect(await checkEarly(source, mode)).toMatchObject(OVER_LIMIT);
      }
    });

    it.each([
      ["compares it", 'TEXT === "" ? 1 : 2'],
      ["measures it", "TEXT.length"],
      ["adds to it", 'TEXT + "."'],
      ["tests it", 'TEXT || "none"'],
      ["passes it to a function", "keep(TEXT)"],
      ["passes it to a built-in", "String(TEXT)"],
      ["puts it in a template", "`${TEXT}.`"],
      ["tags it", "tag`#${store.count++}`"],
      ["puts it in an array", "[TEXT]"],
      ["gives it in place of null", "(null as string | null) ?? TEXT"],
    ])("stops where a call %s before it returns", async (_title, value) => {
      for (const text of [TEXT, "getName()"]) {
        const source = `${STORE}${NAME}const keep = (text: string) => text;
const tag = (_texts: TemplateStringsArray, id: number) => keep("#" + id);
export const add = () => ${value.replace("TEXT", text)};
`;
        expect(await checkEarly(source, mode)).toMatchObject(OVER_LIMIT);
      }
    });

    describe.each([
      ["a function", "export const makeId = () => TEXT;"],
      ["a static method", "export class Ids {\n  static make() {\n    return TEXT;\n  }\n}"],
      [
        "a function that returns another's call",
        "const getId = () => TEXT;\nexport const makeId = () => getId();",
      ],
    ])("where the model builds an argument with %s", (_title, factory) => {
      const getModel = (use: string) => `declare const brand: unique symbol;
type Id = string & { readonly [brand]: true };
${STORE}${ADD}${factory.replace("TEXT", "`#${store.count}` as Id")}
let isOn = false;
export const turnOn = () => {
  isOn = true;
};
let last: Id | undefined;
export const use = (id: Id) => {
  ${use}
  last = id;
};
`;

      it("finds the fault of a call that compares it", async () => {
        const source = getModel(
          'if (!isOn) return;\n  if (last !== undefined && last !== id) throw new Error("two ids");',
        );
        const expected = await checkLate(source);
        expect(expected.message).toContain("two ids");
        const result = await checkEarly(source, mode);
        expect(getCounts(result)).toEqual(getCounts(expected));
        expect(result.trace).toEqual(expected.trace);
      });

      it("stops where a call only keeps it", async () => {
        expect(await checkEarly(getModel("if (!isOn) return;"), mode)).toMatchObject(OVER_LIMIT);
      });
    });

    it.each([
      ["a class", "", "third"],
      [
        "a derived class",
        " extends Base",
        "Derived constructors may only return object or undefined",
      ],
    ])(
      "finds the fault beside %s whose constructor returns it",
      async (_title, heritage, fault) => {
        const source = `${STORE}class Base {}
let isOn = false;
export const turnOn = () => {
  isOn = true;
};
export class Named${heritage} {
  #isNamed = true;
  constructor() {
    ${heritage === "" ? "" : "super();\n    "}return (isOn ? \`#\${store.count++}\` : undefined) as unknown as Named;
  }
  static isNamed(value: object) {
    return #isNamed in value;
  }
}
let turns = 0;
export const use = (named: Named) => {
  store.count++;
  if (isOn && Named.isNamed(named)) turns++;
  if (turns === 3) throw new Error("third");
};
`;
        const expected = await checkLate(source);
        expect(expected.message).toContain(fault);
        const result = await checkEarly(source, mode);
        expect(result.message).toBe(expected.message);
        expect(result.trace).toEqual(expected.trace);
      },
    );

    it.each([
      [
        "that it makes",
        `const getName = () => \`#\${store.count}\`;
const getCopy = () => \`#\${store.count + 1 - 1}\`;
export const check = () => {
  if (getName() !== getCopy()) throw new Error("different");
};
`,
      ],
      [
        "that the model builds",
        `declare const name: unique symbol;
declare const copy: unique symbol;
type Name = string & { readonly [name]: true };
type Copy = string & { readonly [copy]: true };
export const makeName = () => \`#\${store.count}\` as Name;
export const makeCopy = () => \`#\${store.count + 1 - 1}\` as Copy;
export const check = (first: Name, second: Copy) => {
  if ((first as string) !== second) throw new Error("different");
};
`,
      ],
    ])("stops where a call compares two equal texts %s", async (_title, members) => {
      expect(await checkEarly(`${STORE}${ADD}${members}`, mode)).toMatchObject(OVER_LIMIT);
    });

    it.each([
      [
        "a check that returns it in place of a boolean",
        "invariant-violation",
        `export const isNamed = (): boolean =>
  isShown ? (\`#\${store.count}\` as unknown as boolean) : true;
`,
      ],
      [
        "a guard that returns it in place of a Set",
        "error",
        `const getNames = () =>
  isShown ? (\`#\${store.count}\` as unknown as Set<string>) : new Set(["first"]);
export const pick = (name: string) => {
  if (!getNames().has(name)) return;
};
`,
      ],
    ])("finds %s", async (_title, status, members) => {
      const source = `${STORE}${ADD}let isShown = false;
export const show = () => {
  isShown = !isShown;
};
${members}`;
      const expected = await checkLate(source);
      expect(expected.status).toBe(status);
      const result = await checkEarly(source, mode);
      expect(result.message).toBe(expected.message);
      expect(getCounts(result)).toEqual(getCounts(expected));
      expect(result.trace).toEqual(expected.trace);
    });

    it("stops where a function that the model gives takes it", async () => {
      const source = `${STORE}export const add = (use: (text: string) => boolean) => use(${TEXT});\n`;
      expect(await checkEarly(source, mode)).toMatchObject(OVER_LIMIT);
    });

    it.each([
      ["a timer's callback", `setTimeout(() => ${TEXT}, 1);`],
      ["a microtask", `queueMicrotask(() => ${TEXT});`],
      ["a promise's job", `void Promise.resolve().then(() => ${TEXT});`],
      ["a built-in's callback", `[1].map(() => ${TEXT});`],
      ["a getter", `void { get name() { return ${TEXT}; } }.name;`],
      ["an async function", `void (async () => ${TEXT})();`],
      ["an async function after an await", `void (async () => { await null; return ${TEXT}; })();`],
      ["a generator", `(function* () { return ${TEXT}; })().next();`],
      [
        "a generator that another yields with yield*",
        `void [...(function* () { yield yield* (function* () { return ${TEXT}; })(); })()];`,
      ],
      ["an async generator", `void (async function* () { return ${TEXT}; })().next();`],
      [
        "a function whose text a for-await loop awaits",
        `void (async () => { for await (const text of [(() => ${TEXT})()]) void text; })();`,
      ],
    ])("stops where %s returns it", async (_title, step) => {
      const source = `${STORE}export const add = () => {\n  ${step}\n};\n`;
      expect(await checkEarly(source, mode)).toMatchObject(OVER_LIMIT);
    });

    it.each([
      ["at once", `return ${TEXT};`],
      ["after an await", `await null;\n  return ${TEXT};`],
      ["in a for-await loop", `for await (const _turn of [1]) return ${TEXT};`],
    ])("stops where the model calls an async function that returns it %s", async (_title, body) => {
      const source = `${STORE}export const add = async () => {\n  ${body}\n};\n`;
      expect(await checkEarly(source, mode)).toMatchObject(OVER_LIMIT);
    });

    it("stops where the model calls an async function that returns the counter itself", async () => {
      const source = `${STORE}export const add = async () => store.count++;\n`;
      expect(await checkEarly(source, mode)).toMatchObject(OVER_LIMIT);
    });
  });

  it.each([
    ["compares it", 'getName() === "#5"'],
    ["measures it", "getName().length === 3"],
    ["finds a digit in it", 'getName().includes("7")'],
  ])("finds the fault of a caller that %s", async (_title, test) => {
    const source = `${STORE}${NAME}export const add = () => {
  if (${test}) throw new Error("read");
};
`;
    const expected = await checkLate(source);
    expect(expected.message).toContain("read");
    const result = await checkEarly(source);
    expect(getCounts(result)).toEqual(getCounts(expected));
    expect(result.trace).toEqual(expected.trace);
  });

  it("finds the late fault of an invariant beside solid-js's createUniqueId", async () => {
    const source = `const sharedConfig: { context?: object; getNextContextId: () => string } = {
  getNextContextId: () => "",
};
let counter = 0;
export function createUniqueId(): string {
  const context = sharedConfig.context;
  return context ? sharedConfig.getNextContextId() : \`cl-\${counter++}\`;
}
let depth = 0;
export const nest = () => {
  depth++;
};
export const isShallow = () => depth < 4;
`;
    const expected = await checkLate(source);
    expect(expected.status).toBe("invariant-violation");
    expect(expected.trace).toHaveLength(5);
    const result = await checkEarly(source);
    expect(getCounts(result)).toEqual(getCounts(expected));
    expect(result.trace).toEqual(expected.trace);
  });

  it("finds the fault of a thrown counter", async () => {
    const source = `${STORE}${ADD}let turns = 0;
export const turn = () => {
  turns++;
  if (turns === 3) throw store.count;
};
`;
    const expected = await checkLate(source);
    expect(expected.message).toContain("turn throws: 0");
    const result = await checkEarly(source);
    expect(result.message).toBe(expected.message);
    expect(getCounts(result)).toEqual(getCounts(expected));
    expect(result.trace).toEqual(expected.trace);
  });

  it("finds the fault of a thrown error whose message returns it", async () => {
    const source = `${STORE}${ADD}let turns = 0;
export const turn = () => {
  turns++;
  if (turns === 3) throw { get message() { return \`#\${store.count}\`; } };
};
`;
    const expected = await checkLate(source);
    expect(expected.message).toContain("#0");
    const result = await checkEarly(source);
    expect(result.message).toBe(expected.message);
    expect(getCounts(result)).toEqual(getCounts(expected));
    expect(result.trace).toEqual(expected.trace);
  });
});
