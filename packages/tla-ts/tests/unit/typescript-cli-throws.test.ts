import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vite-plus/test";
import { runCli } from "./typescript-cli-harness";

const directory = mkdtempSync(join(tmpdir(), "tla-ts-throws-"));
afterAll(() => rmSync(directory, { recursive: true, force: true }));

const check = (source: string, args: string[] = ["-workers", "1"]) => {
  writeFileSync(join(directory, "spec.ts"), source);
  const result = runCli(directory, [...args, "spec.ts"]);
  return {
    status: result.status,
    stdout: result.stdout,
    notes: result.stdout.split("\n").filter((line) => line.includes("(not a violation)")),
  };
};

const COUNTER = `let count = 0;
export const bump = (): void => {
  count = (count + 1) % 3;
};
`;

describe("notes an error that a function throws in a state and that is no violation", () => {
  const PARSE = `${COUNTER}export const parse = (text: string): number => {
  if (text !== "") throw new Error(\`bad \${text}\`);
  return count;
};
`;

  it.each([
    ["-workers", "1"],
    ["-workers", "4"],
    ["-dfid", "4"],
  ])("once for each function, with %s %s", (...args) => {
    const checked = check(PARSE, args);
    expect(checked.notes).toEqual(['"parse throws (not a violation): bad a"']);
    expect(checked.status).toBe(0);
  });

  it("once for each function, with -simulate", () => {
    const checked = check(PARSE, ["-simulate", "num=20", "-depth", "5"]);
    expect(checked.notes).toHaveLength(1);
    expect(checked.notes[0]).toMatch(/^"parse throws \(not a violation\): bad .*"$/);
    expect(checked.status).toBe(0);
  });

  it.each([
    [
      "that it throws only in a later state",
      'export const read = (): number => {\n  if (count === 2) throw new Error("two");\n  return count;\n};\n',
      '"read throws (not a violation): two"',
    ],
    [
      "of a class that the engine uses too",
      'export const read = (): number => {\n  if (count === 2) throw new TypeError("two");\n  return count;\n};\n',
      '"read throws (not a violation): two"',
    ],
    [
      "that the engine raises and @throws documents",
      "const missing = undefined as { size: number } | undefined;\n/** @throws {TypeError} */\nexport const read = (): number => (count === 2 ? missing!.size : count);\n",
      "\"read throws (not a violation): TypeError: Cannot read properties of undefined (reading 'size')\"",
    ],
    [
      "that a promise rejects with",
      'export const read = async (): Promise<number> => {\n  if (count === 2) throw new Error("two");\n  return count;\n};\n',
      '"read rejects (not a violation): two"',
    ],
    [
      "that an action throws",
      'export const reset = (): void => {\n  if (count === 2) throw new Error("two");\n  count = 0;\n};\n',
      '"reset throws (not a violation): two"',
    ],
    [
      "that is a time",
      "export const read = (): number => {\n  if (count === 2) throw Date.now();\n  return count;\n};\n",
      '"read throws (not a violation): a time from the host\'s clock"',
    ],
    [
      "that is a random number, drawn at load as a draw in each call never ends (#3589)",
      "const chosen = Math.random();\nexport const read = (): number => {\n  if (count === 2) throw chosen;\n  return count;\n};\n",
      '"read throws (not a violation): a value from the host"',
    ],
    [
      "that is a random text",
      "const chosen = Math.random();\nexport const read = (): number => {\n  if (count === 2) throw chosen.toString(36);\n  return count;\n};\n",
      '"read throws (not a violation): a value from the host"',
    ],
    [
      "whose message is a time",
      'export const read = (): number => {\n  if (count === 2) throw Object.assign(new Error("two"), { message: Date.now() });\n  return count;\n};\n',
      '"read throws (not a violation): an object whose message is a time from the host\'s clock"',
    ],
    [
      "whose class sets a time as its message",
      "class Late extends Error {\n  message = Date.now() as never;\n}\nexport const read = (): number => {\n  if (count === 2) throw new Late();\n  return count;\n};\n",
      '"read throws (not a violation): an object whose message is a time from the host\'s clock"',
    ],
    [
      "whose text reads the clock",
      "export const read = (): number => {\n  if (count === 2) throw { toString: () => String(Date.now()) };\n  return count;\n};\n",
      '"read throws (not a violation): an object without a stored message"',
    ],
    [
      "whose message is a getter that calls the host",
      'export const read = (): number => {\n  if (count === 2) throw {\n    get message() {\n      return fetch("https://example.com");\n    },\n  };\n  return count;\n};\n',
      '"read throws (not a violation): an object without a stored message"',
    ],
    [
      "that is a DOMException of the program",
      'export const read = (): number => {\n  if (count === 2) throw new DOMException("gone", "AbortError");\n  return count;\n};\n',
      '"read throws (not a violation): gone"',
    ],
    [
      "without a prototype",
      "export const read = (): number => {\n  if (count === 2) throw Object.create(null);\n  return count;\n};\n",
      '"read throws (not a violation): an object without a stored message"',
    ],
    [
      "that is a symbol",
      'export const read = (): number => {\n  if (count === 2) throw Symbol("two");\n  return count;\n};\n',
      '"read throws (not a violation): a value that isn\'t a string"',
    ],
  ])("%s", (_title, source, note) => {
    const checked = check(COUNTER + source);
    expect(checked.notes).toEqual([note]);
    expect(checked.status).toBe(0);
    expect(checked.stdout).toContain("3 distinct states found, 0 states left on queue.");
  });

  const FLAG = `declare global {
  var flag: string | undefined;
}
export const set = (value: "a" | "b"): void => {
  globalThis.flag = value;
};
`;

  it("that is the reason of an aborted signal", () => {
    const checked = check(
      `${COUNTER}export const read = (): number => {\n  if (count === 2) throw AbortSignal.abort().reason;\n  return count;\n};\n`,
    );
    expect(checked.notes).toEqual(['"read throws (not a violation): This operation was aborted"']);
    expect(checked.status).toBe(0);
  });

  it.each([
    ["in a state of globalThis", 'globalThis.flag === "b"', "b"],
    ["once where the first call throws it too", 'globalThis.flag !== "a"', "undefined"],
  ])("%s", (_title, condition, thrown) => {
    const checked = check(
      `${FLAG}export const read = (): void => {\n  if (${condition}) throw new Error(String(globalThis.flag));\n};\n`,
    );
    expect(checked.notes).toEqual([`"read throws (not a violation): ${thrown}"`]);
    expect(checked.status).toBe(0);
  });

  it("in a state that only a worker reaches first", () => {
    const checked = check(
      `export const store = { count: 0 };
const parts = ((strings: TemplateStringsArray) => strings)\`a\`;
export const add = (step: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8) => {
  store.count = (store.count + step) % 1000;
};
export const readLate = (): number => {
  if (store.count === 900) throw new Error("late");
  return store.count;
};
export const readEarly = (): number => {
  if (store.count === 800) throw new Error("early");
  return store.count;
};
export const isFine = () => parts.length === 1;
`,
      ["-workers", "4"],
    );
    expect(checked.notes).toEqual([
      '"readEarly throws (not a violation): early"',
      '"readLate throws (not a violation): late"',
    ]);
    expect(checked.status).toBe(0);
  });
});

describe("notes an action's own error and keeps the state that it wrote, but notes no exit", () => {
  it.each(["1", "4"])("with -workers %s", (workers) => {
    const checked = check(
      `export const store = { count: 0, isSpent: false };
const parts = ((strings: TemplateStringsArray) => strings)\`a\`;
export const add = (step: 1 | 2 | 3 | 4) => {
  store.count = (store.count + step) % 600;
};
export const leave = (): void => {
  if (store.count === 560) process.exit(0);
};
export const spend = (): void => {
  if (store.count !== 570) return;
  store.isSpent = true;
  throw new Error("spent");
};
export const refuse = (): void => {
  if (store.count === 580) throw new Error("refused");
};
export const isFine = () => parts.length === 1;
`,
      ["-workers", workers],
    );
    expect(checked.notes).toEqual([
      '"spend throws (not a violation): spent"',
      '"refuse throws (not a violation): refused"',
    ]);
    expect(checked.stdout).toContain(" 1200 distinct states found, 0 states left on queue.");
    expect(checked.status).toBe(0);
  });
});

describe.each([
  [
    [],
    "tla-ts keeps at most 2 calls of wake at spec.ts:9 waiting for a timer or an immediate at once, so it doesn't check one more. -calls 3 raises the limit",
    "19201 states generated, 3600 distinct states found, 0 states left on queue.",
  ],
  [
    ["-checkTypes"],
    "wake at spec.ts:9 sets a timer. tla-ts runs the callback before the next action, so it doesn't check what happens when another action runs first",
    "6001 states generated, 1200 distinct states found, 0 states left on queue.",
  ],
])("notes in the same order with the flags %j", (flags, timerNote, counts) => {
  it.each(["1", "4"])(
    "a throw in each state, a timer in each state and a throw in a late state, with -workers %s",
    (workers) => {
      const checked = check(
        `export const store = { count: 0, isDone: false };
const parts = ((strings: TemplateStringsArray) => strings)\`a\`;
export const add = (step: 1 | 2 | 3 | 4) => {
  store.count = (store.count + step) % 600;
};
export const read = (page: 1): number => {
  throw new Error("any");
};
export const wake = () => {
  setTimeout(() => (store.isDone = true), 10);
};
export const readLate = (page: 1): number => {
  if (store.count === 580) throw new Error("late");
  return page;
};
export const isFine = () => parts.length === 1;
`,
        [...flags, "-workers", workers],
      );
      expect(
        checked.stdout
          .split("\n")
          .filter((line) =>
            /not a violation|sets a timer|tla-ts keeps|distinct states found, 0/.test(line),
          ),
      ).toEqual([
        '"read throws (not a violation): any"',
        timerNote,
        '"readLate throws (not a violation): late"',
        counts,
      ]);
      expect(checked.status).toBe(0);
    },
  );
});

it.each(["1", "4"])(
  "notes beside a counter what a search without a proof notes, in the same order, with -workers %s",
  (workers) => {
    const checked = check(
      `let mode = "none";
export const turn = () => {
  mode = mode === "none" ? "one" : "two";
};
type Digit = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
const store = { count: 0 };
export const add = (first: Digit, second: Digit, third: Digit, fourth: Digit) => {
  store.count++;
};
export const pick = (left: 0 | 1, right: 0 | 1, third: 0 | 1) => {
  if (mode === "one" && (left + right === 2 || third === 1)) {
    throw new Error(\`pick \${left} \${right} \${third}\`);
  }
};
export const read = () => {
  if (mode === "one") throw new Error("one");
};
export const swap = (left: 0 | 1, right: 0 | 1) => {
  if (mode === "two" && left + right === 2) throw new Error("two");
};
export const drop = () => {
  if (mode === "two") throw new Error("two");
};
`,
      ["-workers", workers],
    );
    expect(checked.stdout).toContain("store.count counts up for ever");
    expect(checked.notes).toEqual([
      '"pick throws (not a violation): pick 1 1 0"',
      '"read throws (not a violation): one"',
      '"swap throws (not a violation): two"',
      '"drop throws (not a violation): two"',
    ]);
  },
);

describe("notes no error", () => {
  const THROWS =
    'export const read = (): number => {\n  if (count === 2) throw new Error("two");\n  return count;\n};\n';

  it("that -strictThrows makes a violation", () => {
    const checked = check(COUNTER + THROWS, ["-strictThrows"]);
    expect(checked.notes).toEqual([]);
    expect(checked.status).toBe(14);
  });

  it("that fails the run", () => {
    const checked = check(
      `${COUNTER}const missing = undefined as { size: number } | undefined;\nexport const read = (): number => (count === 2 ? missing!.size : count);\n`,
    );
    expect(checked.notes).toEqual([]);
    expect(checked.status).toBe(14);
  });
});

describe("notes what a function without state throws", () => {
  it.each([
    ["a time", "Date.now()", "a time from the host's clock"],
    ["an object", "{ at: Date.now() }", "an object without a stored message"],
    ["a DOMException", 'new DOMException("gone", "AbortError")', "gone"],
  ])("%s", (_title, thrown, note) => {
    const checked = check(
      `export const read = (choice: 1 | 2): number => {\n  if (choice === 2) throw ${thrown};\n  return choice;\n};\n`,
    );
    expect(checked.notes).toEqual([`"read throws (not a violation): ${note}"`]);
    expect(checked.status).toBe(0);
  });
});

describe("fails a function that throws a value of the host, with -strictThrows", () => {
  it.each([
    ["a time", "Date.now()", "a time from the host's clock"],
    ["a random number", "Math.random()", "a value from the host"],
    [
      "an error whose message is a time",
      'Object.assign(new Error("two"), { message: Date.now() })',
      "an object whose message is a time from the host's clock",
    ],
  ])("%s", (_title, thrown, text) => {
    const checked = check(
      `export const read = (choice: 1 | 2): number => {\n  if (choice === 2) throw ${thrown};\n  return choice;\n};\n`,
      ["-strictThrows", "-workers", "1"],
    );
    expect(checked.stdout).toContain(`"read throws: ${text}"`);
    expect(checked.status).toBe(10);
  });

  it("a time in a state", () => {
    const checked = check(
      `${COUNTER}export const read = (): number => {\n  if (count === 2) throw Date.now();\n  return count;\n};\n`,
      ["-strictThrows", "-workers", "1"],
    );
    expect(checked.stdout).toContain('"a time from the host\'s clock"');
    expect(checked.status).toBe(14);
  });

  it("and stops where the thrown object's own toString reads the time", () => {
    const checked = check(
      "export const read = (choice: 1 | 2): number => {\n  if (choice === 2) throw { toString: () => String(Date.now()) };\n  return choice;\n};\n",
      ["-strictThrows", "-workers", "1"],
    );
    expect(checked.stdout).toContain("tla-ts can't read the host's clock");
    expect(checked.status).toBe(75);
  });
});
