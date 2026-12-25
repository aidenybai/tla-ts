import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { describe, expect, it, onTestFinished } from "vite-plus/test";
import { TlaComparisonError } from "../../src/errors";
import { createSolver } from "../../src/typescript/same/solve";
import {
  createTerms,
  evaluateTerms,
  getSubterms,
  type Constant,
  type Operator,
  type Sort,
  type Term,
} from "../../src/typescript/same/terms";
import { ANSWERS_WITHOUT_PROOF } from "./same-solver-answers";
import { createSameHarness } from "./same-harness";

const NUMBERS = [
  0,
  -0,
  1,
  -1,
  0.1,
  -2.5,
  3,
  5e-324,
  2 ** 53,
  1.7976931348623157e308,
  NaN,
  Infinity,
  -Infinity,
];

const TEXTS = ["", "a", "ab", "b", "B", '"\\', "\uD800", "\uFFFF", "\uD83D\uDE00"];

const NUMBER_PAIRS = NUMBERS.flatMap((left) => NUMBERS.map((right) => [left, right]));

const TEXT_PAIRS = TEXTS.flatMap((left) => TEXTS.map((right) => [left, right]));

interface Checked {
  operator: Operator;
  sort: Sort;
  inputs: readonly (readonly Constant[])[];
  compute: (left: never, right: never) => Constant;
}

const CHECKED: Checked[] = [
  {
    operator: "add",
    sort: "Num",
    inputs: NUMBER_PAIRS,
    compute: (left: number, right: number) => left + right,
  },
  {
    operator: "subtract",
    sort: "Num",
    inputs: NUMBER_PAIRS,
    compute: (left: number, right: number) => left - right,
  },
  {
    operator: "multiply",
    sort: "Num",
    inputs: NUMBER_PAIRS,
    compute: (left: number, right: number) => left * right,
  },
  {
    operator: "divide",
    sort: "Num",
    inputs: NUMBER_PAIRS,
    compute: (left: number, right: number) => left / right,
  },
  {
    operator: "larger",
    sort: "Num",
    inputs: NUMBER_PAIRS,
    compute: (left: number, right: number) => Math.max(left, right),
  },
  {
    operator: "smaller",
    sort: "Num",
    inputs: NUMBER_PAIRS,
    compute: (left: number, right: number) => Math.min(left, right),
  },
  {
    operator: "isLess",
    sort: "Num",
    inputs: NUMBER_PAIRS,
    compute: (left: number, right: number) => left < right,
  },
  {
    operator: "isAtMost",
    sort: "Num",
    inputs: NUMBER_PAIRS,
    compute: (left: number, right: number) => left <= right,
  },
  {
    operator: "isSameNumber",
    sort: "Num",
    inputs: NUMBER_PAIRS,
    compute: (left: number, right: number) => left === right,
  },
  {
    operator: "equal",
    sort: "Num",
    inputs: NUMBER_PAIRS,
    compute: (left: number, right: number) => Object.is(left, right),
  },
  {
    operator: "negate",
    sort: "Num",
    inputs: NUMBERS.map((value) => [value]),
    compute: (value: number) => -value,
  },
  {
    operator: "absolute",
    sort: "Num",
    inputs: NUMBERS.map((value) => [value]),
    compute: (value: number) => Math.abs(value),
  },
  {
    operator: "root",
    sort: "Num",
    inputs: NUMBERS.map((value) => [value]),
    compute: (value: number) => Math.sqrt(value),
  },
  {
    operator: "floor",
    sort: "Num",
    inputs: NUMBERS.map((value) => [value]),
    compute: (value: number) => Math.floor(value),
  },
  {
    operator: "ceiling",
    sort: "Num",
    inputs: NUMBERS.map((value) => [value]),
    compute: (value: number) => Math.ceil(value),
  },
  {
    operator: "truncate",
    sort: "Num",
    inputs: NUMBERS.map((value) => [value]),
    compute: (value: number) => Math.trunc(value),
  },
  {
    operator: "isNaN",
    sort: "Num",
    inputs: NUMBERS.map((value) => [value]),
    compute: (value: number) => Number.isNaN(value),
  },
  {
    operator: "concatenate",
    sort: "String",
    inputs: TEXT_PAIRS,
    compute: (left: string, right: string) => left + right,
  },
  {
    operator: "startsWith",
    sort: "String",
    inputs: TEXT_PAIRS,
    compute: (left: string, right: string) => left.startsWith(right),
  },
  {
    operator: "endsWith",
    sort: "String",
    inputs: TEXT_PAIRS,
    compute: (left: string, right: string) => left.endsWith(right),
  },
  {
    operator: "includes",
    sort: "String",
    inputs: TEXT_PAIRS,
    compute: (left: string, right: string) => left.includes(right),
  },
  {
    operator: "isTextLess",
    sort: "String",
    inputs: TEXT_PAIRS,
    compute: (left: string, right: string) => left < right,
  },
  {
    operator: "getLength",
    sort: "String",
    inputs: TEXTS.map((value) => [value]),
    compute: (value: string) => value.length,
  },
];

interface Traced {
  term: Term;
  compute: (assignment: ReadonlyMap<Term, Constant>) => Constant;
}

const createPick = () => {
  let seed = 1;
  return <Entry>(entries: readonly Entry[]): Entry => {
    seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
    return entries[(seed >>> 8) % entries.length];
  };
};

const getSort = (constant: Constant, operator: Operator): Sort =>
  typeof constant === "boolean"
    ? "Bool"
    : typeof constant === "string"
      ? "String"
      : operator === "getLength"
        ? "Int"
        : "Num";

const startSolver = (workLimit: number) => {
  const solver = createSolver(workLimit, "can't compare");
  onTestFinished(solver.close);
  return solver.solve;
};

const setFakeZ3 = (script: string | undefined) => {
  const directory = mkdtempSync(join(tmpdir(), "tla-ts-same-z3-"));
  const originalPath = process.env.PATH;
  onTestFinished(() => {
    process.env.PATH = originalPath;
    rmSync(directory, { recursive: true });
  });
  process.env.PATH = directory;
  if (script === undefined) return;
  writeFileSync(join(directory, "z3"), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
  process.env.PATH = [directory, "/usr/bin", "/bin"].join(delimiter);
};

describe("the operators as the solver knows them", () => {
  for (const checked of CHECKED) {
    it(`${checked.operator} gives what JavaScript gives`, async () => {
      const terms = createTerms();
      const solve = startSolver(20_000_000);
      const given: ReturnType<typeof terms.createSymbol>[] = [];
      const results = checked.inputs.map((input) => {
        const symbols = input.map(() => terms.createSymbol(checked.sort));
        given.push(...symbols);
        const expected: Constant = Reflect.apply(checked.compute, undefined, input);
        return terms.apply(
          "equal",
          terms.apply(checked.operator, ...symbols),
          terms.literal(getSort(expected, checked.operator), expected),
        );
      });
      const constants = checked.inputs.flat();
      const bound = given.map((symbol, index) =>
        terms.apply("equal", symbol, terms.literal(checked.sort, constants[index])),
      );
      expect(await solve(bound)).toMatchObject({ kind: "possible" });
      expect(await solve([...bound, terms.not(terms.and(...results))])).toEqual({
        kind: "impossible",
      });
    });
  }

  it("gives up after the same amount of work every time", async () => {
    const terms = createTerms();
    const [left, right, last] = [1, 2, 3].map(() => terms.createSymbol("Num"));
    const claim = terms.not(
      terms.apply(
        "equal",
        terms.apply("multiply", terms.apply("multiply", left, right), last),
        terms.apply("multiply", terms.apply("multiply", right, left), last),
      ),
    );
    const open = terms.not(
      terms.apply("equal", terms.apply("divide", left, right), terms.apply("divide", right, last)),
    );
    expect(await startSolver(1000)([claim])).toEqual({ kind: "impossible" });
    expect(await startSolver(1000)([open])).toEqual({ kind: "unknown" });
    expect(await startSolver(1000)([open])).toEqual({ kind: "unknown" });
  });

  it("simplifies terms without changing their values", () => {
    const pick = createPick();
    for (let round = 0; round < 300; round++) {
      const terms = createTerms();
      const numbers: Traced[] = NUMBERS.slice(0, 4).map((value) => ({
        term: terms.literal("Num", value),
        compute: () => value,
      }));
      const texts: Traced[] = ["", "a"].map((value) => ({
        term: terms.literal("String", value),
        compute: () => value,
      }));
      const flags: Traced[] = [];
      const symbols = (["Num", "Num", "String", "Bool", "Bool", "Bool"] as const).map((sort) => {
        const term = terms.createSymbol(sort);
        const traced = {
          term,
          compute: (given: ReadonlyMap<Term, Constant>) => given.get(term) ?? 0,
        };
        (sort === "Num" ? numbers : sort === "String" ? texts : flags).push(traced);
        return term;
      });
      for (let step = 0; step < 60; step++) {
        const [left, right] = [pick(numbers), pick(numbers)];
        const [first, second] = [pick(flags), pick(flags)];
        const text = pick(texts);
        const both = pick([
          () => ({
            term: terms.apply("isLess", left.term, right.term),
            compute: (given) => left.compute(given) < right.compute(given),
          }),
          () => ({
            term: terms.apply("isAtMost", left.term, right.term),
            compute: (given) => left.compute(given) <= right.compute(given),
          }),
          () => ({
            term: terms.apply("isSameNumber", left.term, right.term),
            compute: (given) => left.compute(given) === right.compute(given),
          }),
          () => ({
            term: terms.apply("equal", left.term, right.term),
            compute: (given) => Object.is(left.compute(given), right.compute(given)),
          }),
          () => ({
            term: terms.apply("equal", first.term, second.term),
            compute: (given) => first.compute(given) === second.compute(given),
          }),
          () => ({
            term: terms.and(first.term, second.term),
            compute: (given) => first.compute(given) === true && second.compute(given) === true,
          }),
          () => ({
            term: terms.or(first.term, terms.not(second.term)),
            compute: (given) => first.compute(given) === true || second.compute(given) === false,
          }),
        ] satisfies (() => Traced)[])();
        flags.push(both);
        numbers.push(
          {
            term: terms.choose(first.term, left.term, right.term),
            compute: (given) => (first.compute(given) === true ? left : right).compute(given),
          },
          {
            term: terms.apply("toFloat", terms.apply("getLength", text.term)),
            compute: (given) => String(text.compute(given)).length,
          },
          {
            term: terms.apply("add", left.term, right.term),
            compute: (given) => Number(left.compute(given)) + Number(right.compute(given)),
          },
        );
      }
      const traced = [...numbers, ...flags];
      const ordered = getSubterms(traced.map((entry) => entry.term));
      const picked = new Map(
        symbols.map((symbol): [Term, Constant] => [
          symbol,
          pick<Constant>(
            symbol.sort === "Num" ? NUMBERS : symbol.sort === "String" ? TEXTS : [true, false],
          ),
        ]),
      );
      const values = evaluateTerms(ordered, picked);
      for (const entry of traced) expect(values.get(entry.term)).toBe(entry.compute(picked));
    }
  });
});

describe("answers from Z3 that prove nothing", () => {
  const ask = async () => {
    const terms = createTerms();
    return startSolver(1000)([terms.createSymbol("Bool")]);
  };

  for (const answer of ANSWERS_WITHOUT_PROOF) {
    it(answer.title, async () => {
      setFakeZ3(answer.script);
      await expect(ask()).rejects.toThrow(TlaComparisonError);
      await expect(ask()).rejects.toThrow(`can't compare: ${answer.reason}`);
    });
  }

  it("unknown", async () => {
    setFakeZ3("echo unknown; echo '(:rlimit 1)'");
    expect(await ask()).toEqual({ kind: "unknown" });
  });

  it("a Z3 that isn't installed", async () => {
    setFakeZ3(undefined);
    await expect(ask()).rejects.toThrow(
      "can't compare: Z3 is not installed. Get it from https://github.com/Z3Prover/z3/releases and put it on the PATH.",
    );
  });

  it("a Z3 that can't start", async () => {
    setFakeZ3(undefined);
    writeFileSync(join(process.env.PATH ?? "", "z3"), "#!/no-such-shell\n", { mode: 0o755 });
    await expect(ask()).rejects.toThrow("can't compare: it can't run Z3");
  });
});

describe("functions that need a proof", () => {
  const harness = createSameHarness();
  const source = `
    export const first = (value: number) => value * 2;
    export const second = (value: number) => value + value;`;

  it("are the same once Z3 proves it", async () => {
    expect(await harness.compare(source, "first", "second")).toMatchObject({ kind: "same" });
  });

  it("aren't different where Z3 gives an input that shows no difference", async () => {
    setFakeZ3(
      `echo sat; echo '(:rlimit 1)'; for file; do :; done; sed -n 's/^(get-value (\\(.*\\)))$/((\\1 (_ NaN 11 53)))/p' "$file"`,
    );
    await expect(harness.compare(source, "first", "second")).rejects.toThrow(
      "it found no proof and no input where they differ",
    );
  });

  it("aren't the same where Z3 is missing", async () => {
    setFakeZ3(undefined);
    await expect(harness.compare(source, "first", "second")).rejects.toThrow(
      "tla-ts can't compare first and second: Z3 is not installed.",
    );
  });

  it("aren't the same where Z3 is missing and nothing is left to prove", async () => {
    setFakeZ3(undefined);
    await expect(harness.compare(source, "first", "first")).rejects.toThrow(
      "tla-ts can't compare first and first: Z3 is not installed.",
    );
  });
});
