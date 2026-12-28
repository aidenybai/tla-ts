import { describe, expect, it } from "vite-plus/test";
import { EXIT_STATUS, getExitCode } from "../../src/exit-codes";
import { createSameHarness } from "./same-harness";

interface Stop {
  title: string;
  source: string;
  reason: string;
}

const ONE = "(value: number) => 1";

const STOPS: Stop[] = [
  {
    title: "a top-level variable that a function reads",
    source: `let counter = 0; export const first = (value: number) => value + counter; export const second = ${ONE};`,
    reason: "it doesn't model counter, a top-level variable that can change",
  },
  {
    title: "a top-level variable that a function writes",
    source: `let counter = 0; export const first = (value: number) => { counter = value; return 1; }; export const second = ${ONE};`,
    reason: "it doesn't model a change to counter, a top-level variable",
  },
  {
    title: "a top-level object that something changes",
    source: `const settings = { limit: 3 }; export const setLimit = (value: number) => { settings.limit = value; }; export const first = (value: number) => settings.limit; export const second = (value: number) => 3;`,
    reason: "it doesn't model settings, a top-level object that can change",
  },
  {
    title: "a top-level object that another file can change",
    source: `export const settings = { limit: 3 }; export const first = (value: number) => settings.limit; export const second = (value: number) => 3;`,
    reason: "it doesn't model settings, a top-level object that can change",
  },
  {
    title: "a top-level array that a function adds to",
    source: `const seen: number[] = []; export const first = (value: number) => { seen.push(value); return 1; }; export const second = ${ONE};`,
    reason: "it doesn't model seen, a top-level object that can change",
  },
  {
    title: "console output",
    source: `export const first = (value: number) => { console.log(value); return 1; }; export const second = ${ONE};`,
    reason: "it doesn't model console",
  },
  {
    title: "the clock",
    source: `export const first = () => Date.now(); export const second = () => Date.now();`,
    reason: "it doesn't model Date.now()",
  },
  {
    title: "random numbers",
    source: `export const first = () => Math.random(); export const second = () => Math.random();`,
    reason: "it doesn't model Math.random()",
  },
  {
    title: "a call into another file",
    source: `import { double } from "./other.ts"; export const first = (value: number) => double(value); export const second = (value: number) => value * 2;`,
    reason: "it doesn't model double, which another file declares, yet",
  },
  {
    title: "a change to an argument's property",
    source: `export const first = (user: { name: string }) => { user.name = ""; return 1; }; export const second = (user: { name: string }) => 1;`,
    reason: "it doesn't model a function that changes its arguments yet",
  },
  {
    title: "a change to an array argument",
    source: `export const first = (values: number[]) => { values.push(1); return 1; }; export const second = (values: number[]) => 1;`,
    reason: "it doesn't model a function that changes its arguments yet",
  },
  {
    title: "a TypeError whose message Node writes",
    source: `export const first = (user: { name: string } | null) => user!.name; export const second = (user: { name: string } | null) => { if (user === null) throw new TypeError("null"); return user.name; };`,
    reason: "it doesn't model the TypeError that Node throws for user!.name",
  },
  {
    title: "a change to a constant, which throws a TypeError",
    source: `export const first = (value: number) => { const kept = value; kept = 1; return kept; }; export const second = ${ONE};`,
    reason: "it doesn't model kept = 1",
  },
  {
    title: "a variable read before its declaration, which throws a ReferenceError",
    source: `export const first = (value: number) => { const get = () => late; const seen = value > 0 ? get() : 1; const late = 1; return seen; }; export const second = ${ONE};`,
    reason: "it doesn't model using late before its declaration",
  },
  {
    title: "whether two arguments are one object",
    source: `export const first = (left: { id: string }, right: { id: string }) => left === right; export const second = (left: { id: string }, right: { id: string }) => false;`,
    reason: "it doesn't model whether two arguments are one object, as in left === right",
  },
  {
    title: "an index that a callback takes",
    source: `export const first = (values: number[]) => values.map((value, index) => index); export const second = (values: number[]) => values.map((value) => 0);`,
    reason: "it doesn't model the index that an array method passes yet",
  },
  {
    title: "a property that the type leaves out",
    source: `type Shape = { side: number } | { width: number }; export const first = (shape: Shape) => { const side = (shape as { side?: number }).side; return 1; }; export const second = (shape: Shape) => 1;`,
    reason: "it doesn't model a property that a type leaves out: side",
  },
  {
    title: "a function that a function returns",
    source: `export const first = (value: number) => () => value; export const second = (value: number) => () => value;`,
    reason: "it doesn't compare functions that a function returns",
  },
  {
    title: "recursion",
    source: `export const first = (value: number): number => (value > 0 ? first(value - 1) : 1); export const second = ${ONE};`,
    reason: "it doesn't model recursion",
  },
  {
    title: "a while loop",
    source: `export const first = (value: number) => { while (value > 1) value -= 1; return 1; }; export const second = ${ONE};`,
    reason: "it doesn't model while (value > 1) value -= 1;",
  },
  {
    title: "async functions",
    source: `export const first = async (value: number) => 1; export const second = async (value: number) => 1;`,
    reason: "it doesn't model async functions and generators",
  },
  {
    title: "an argument with a symbol as a key",
    source: `export const first = (value: { size: number; [Symbol.toStringTag]: string }) => ({ ...value }); export const second = (value: { size: number; [Symbol.toStringTag]: string }) => ({ size: value.size });`,
    reason: "it doesn't model an argument of type",
  },
  ...["any", "unknown", "object", "bigint", "() => void", "{ length: number }"].map((type) => ({
    title: `an argument of type ${type}`,
    source: `export const first = (value: ${type}) => 1; export const second = (value: ${type}) => 1;`,
    reason: `it doesn't model an argument of type ${type} yet`,
  })),
  {
    title: "an argument whose type holds functions",
    source: `export const first = (value: Map<string, number>) => 1; export const second = (value: Map<string, number>) => 1;`,
    reason: "it doesn't model an argument of type Map<string, number>, which holds () => void, yet",
  },
  {
    title: "different parameter counts",
    source: `export const first = (left: number) => 1; export const second = (left: number, right: number) => 1;`,
    reason: "first takes 1 parameters and second takes 2",
  },
  {
    title: "unrelated parameter types",
    source: `export const first = (value: number) => 1; export const second = (value: string) => 1;`,
    reason: "they take different types for value",
  },
];

describe("what the comparison of two functions doesn't model", () => {
  const harness = createSameHarness();
  harness.write("export const double = (value: number) => value * 2;", "other.ts");

  for (const stop of STOPS) {
    it(`stops at ${stop.title}`, async () => {
      const error: unknown = await harness
        .compare(stop.source, "first", "second")
        .catch((error_: unknown) => error_);
      if (!(error instanceof Error)) throw new TypeError(`No error for ${stop.title}`);
      expect(error.name).toBe("TlaComparisonError");
      expect(error.message).toContain(
        `tla-ts can't compare first and second: ${stop.reason.replace("{ length: number }", "{ length: number; }")}`,
      );
      expect(getExitCode(error)).toBe(EXIT_STATUS.specEvaluationFailure);
    });
  }

  it.each([
    [
      "declares a name twice",
      "let kept = value; let kept = 1; return kept;",
      "Cannot redeclare block-scoped variable 'kept'.",
    ],
    ["breaks out of no loop", "break;", "Jump target cannot cross function boundary."],
  ])("rejects a function that %s, which Node doesn't load", async (_title, body, message) => {
    const source = `export const first = (value: number) => { ${body} }; export const second = first;`;
    const error: unknown = await harness
      .compare(source, "first", "first")
      .catch((error_: unknown) => error_);
    if (!(error instanceof Error)) throw new TypeError("No error");
    expect(error.message).toContain(message);
    expect(getExitCode(error) ?? EXIT_STATUS.error).toBe(EXIT_STATUS.error);
  });

  it("compares functions in a file with an unrelated type error", async () => {
    const source = `
      export const broken: string = missing;
      export const first = (value: number) => value + 1;
      export const second = (value: number) => 1 + value;`;
    expect((await harness.compare(source, "first", "second")).kind).toBe("same");
  });

  it("says what it proved for short arrays only", async () => {
    const source = `
      export const first = (rows: number[][]) => { let sum = 0; for (const row of rows) for (const cell of row) sum += cell; return sum; };
      export const second = (rows: number[][]) => { let sum = 0; for (const row of rows) for (const cell of row) sum = cell + sum; return sum; };`;
    await expect(harness.compare(source, "first", "second")).rejects.toThrow(
      "tla-ts can't tell whether first and second are the same: they do the same for every array of up to 3 elements, but it found no proof for longer ones",
    );
  });

  it("claims nothing for short arrays when it gives up on one of them", async () => {
    const source = `
      export const first = (values: number[]) => values.filter((value) => Math.sin(value) > 2).length;
      export const second = (values: number[]) => 0;`;
    await expect(harness.compare(source, "first", "second")).rejects.toThrow(
      "tla-ts can't compare first and second: it doesn't model Math.sin(value)",
    );
  });
});
