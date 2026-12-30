import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vite-plus/test";
import type { CheckOptions } from "../../src/check";
import { compileTypeScriptFile } from "../../src/cli/typescript";
import { natives } from "../../src/js-tla-native";
import { check } from "../../src/parallel";
import { parseModule } from "../../src/parser";
import type { CliSettings } from "../../src/search";
import type { StateExpansion } from "../../src/state-expansion";
import {
  type SuccessorLaunch,
  type SuccessorWorkerLauncher,
  successorWorkerLauncher,
  visitExpansion,
} from "../../src/successor-workers";
import { encodeWorkerModules } from "../../src/typescript/spec/worker-program";
import { encodeWorkerValues } from "../../src/typescript/spec/worker-values";
import { formatValue, getModelValueCount, getValueFlags, type Value } from "../../src/values";

const directory = mkdtempSync(join(tmpdir(), "tla-ts-ahead-"));
afterAll(() => rmSync(directory, { recursive: true, force: true }));

type Use = "none" | "dropped" | "repeated" | "taken" | "left";

interface Counts {
  kept: number;
  dropped: number;
  left?: number;
}

const createLaunch = (use: Use, counts: Counts) => (): SuccessorLaunch => ({
  start: (startup, _seeds, states, levels, _first, _least, reportedEvents, expandHere) => {
    const expansions = new Map<number, StateExpansion | undefined>();
    const seen = new Int32Array(2);
    return {
      take: (index, isSeen) => {
        if (use === "none" || expandHere === undefined) return undefined;
        const last = use === "repeated" ? index : index + 1;
        for (let position = states.length - 1; position >= last; position--) {
          if (expansions.has(position)) continue;
          const expansion = expandHere(
            states[position],
            levels[position],
            seen,
            startup.isRepeatSkipped,
            () => {
              if (use !== "left") return false;
              counts.left = (counts.left ?? 0) + 1;
              return true;
            },
          );
          const isKept = expansion?.isKept === true;
          counts[isKept ? "kept" : "dropped"]++;
          expansions.set(position, isKept ? expansion : undefined);
        }
        const expansion = expansions.get(index);
        if ((use !== "taken" && use !== "left") || expansion === undefined) return undefined;
        return visitExpansion(expansion, reportedEvents, isSeen);
      },
      addSeen: () => {},
      stop: () => {},
    };
  },
  stop: () => {},
});

const run = async (
  use: Use,
  options: CheckOptions & CliSettings & Required<Pick<CheckOptions, "preparedModules">>,
  encodeValues: SuccessorWorkerLauncher["encodeValues"] = (modules, environment) =>
    encodeWorkerValues(modules, environment, new Set()),
) => {
  const counts: Counts = { kept: 0, dropped: 0 };
  const shown: string[] = [];
  const noteOnce = (note: string) => {
    if (!shown.includes(note)) shown.push(note);
  };
  const result = await check({
    ...options,
    onPrint: (text) => shown.push(text),
    onTaskLeft: (binding, task, isInSearch) => {
      if (isInSearch) noteOnce(`${binding}: ${task}`);
    },
    onThrow: (binding) => {
      noteOnce(`${binding}: throw`);
      return undefined;
    },
    onLawMet: noteOnce,
    workers: 2,
    getWorkerProgram: encodeWorkerModules([]),
    successorWorkers: {
      launch: createLaunch(use, counts),
      encodeValues,
    },
  });
  const trace = (result.violation ?? result.failure)?.trace ?? [];
  return {
    counts,
    outcome: {
      shown,
      status: result.status,
      failure: result.failure?.message,
      states: [result.generatedStates, result.distinctStates, result.queuedStates, result.depth],
      trace: trace.map((step) => Object.values(step.state).map((value) => formatValue(value))),
      left: [getValueFlags(), getModelValueCount()],
    },
  };
};

const RUNTIME = `---- MODULE Runtime ----
EXTENDS Naturals, Sequences, TLC, TLCExt
Joined == {"n" \\o "1", "n" \\o "2", "n" \\o "3"}
Pair == <<1, 2>>
Mixed == [a : {1}, c : SUBSET {3, 2}] \\cup [b : {2}, a : {3, 1}]
Same == [number \\in Nat |-> number]
Read(number) == IF number = 3 THEN Joined ELSE {Pair}
====`;

const checkSpec = (
  use: Use,
  init: string,
  next: string,
  violation: string,
  encodeValues?: SuccessorWorkerLauncher["encodeValues"],
) =>
  run(
    use,
    {
      source: `---- MODULE Spec ----
EXTENDS Runtime
VARIABLES at, seen
Init == ${init}
Next == at < 4 /\\ at' = at + 10 /\\ ${next}
Holds == ${violation}
====`,
      config: "INIT Init\nNEXT Next\nINVARIANT Holds\nCHECK_DEADLOCK FALSE",
      maxSetSize: 1_000_001,
      preparedModules: [
        {
          name: "Runtime",
          text: RUNTIME,
          tokens: [],
          module: parseModule(RUNTIME),
          levels: undefined,
        },
      ],
    },
    encodeValues,
  );

const FROM_THREE = "at \\in 1..3 /\\ seen = {}";
const PRINTED_LAST = "at < 13 \\/ (PrintT(seen) /\\ FALSE)";

const WORKERS = join(import.meta.dirname, "../fixtures/typescript/workers");

describe("a state that the search expands before its turn", () => {
  it.each([
    [
      "reads a constant that ranks new strings, which waits for the turn again",
      `seen' = IF at = 1 THEN {"n" \\o "3", "n" \\o "2"} ELSE Read(at)`,
      ['{"n3", "n2", "n1"}'],
      { kept: 2, dropped: 2 },
    ],
    [
      "reads a constant that ranks nothing, which waits for the turn again",
      "seen' = Read(at - 1)",
      ["{<<1, 2>>}"],
      { kept: 2, dropped: 2 },
    ],
    [
      "sorts strings that no earlier state ranked",
      "seen' = {ToString(20 - at), ToString(21 - at)}",
      ['{"18", "17"}'],
      { kept: 2, dropped: 2 },
    ],
    [
      "creates model values",
      `seen' = {TLCModelValue(ToString(20 - at)), TLCModelValue(ToString(21 - at))}`,
      ["{18, 17}"],
      { kept: 2, dropped: 2 },
    ],
    [
      "keeps constants with TLCEval that rank new strings",
      `seen' = {TLCEval("n" \\o "3"), TLCEval("n" \\o "2")}`,
      ['{"n3", "n2"}'],
      { kept: 2, dropped: 2 },
    ],
    ["reads its level", `seen' = {TLCGet("level")}`, ["{1}"], { kept: 4, dropped: 0 }],
  ])("%s", async (_title, next, shown, counts) => {
    const expected = await checkSpec("none", FROM_THREE, next, PRINTED_LAST);
    expect([expected.outcome.status, expected.outcome.shown]).toEqual([
      "invariant-violation",
      shown,
    ]);
    for (const use of ["dropped", "taken"] as const) {
      expect(await checkSpec(use, FROM_THREE, next, PRINTED_LAST)).toEqual({
        counts,
        outcome: expected.outcome,
      });
    }
  });

  it.each([
    ["creates a set that it streams", "(SUBSET {at}) \\cup (SUBSET {9}) # {} /\\ seen' = {}"],
    [
      "creates a set that it streams and typed model values, then stops at a constant",
      `(SUBSET {at}) \\cup (SUBSET {9}) # {TLCModelValue("a_" \\o ToString(at))} /\\ seen' = Read(at)`,
    ],
  ])("%s, and leaves no mark on the values before it", async (_title, last) => {
    const next = `IF at = 1 THEN seen' = {} ELSE ${last}`;
    const expected = await checkSpec("none", FROM_THREE, next, "at # 11");
    expect([expected.outcome.status, expected.outcome.left]).toEqual([
      "invariant-violation",
      [0, 0],
    ]);
    for (const use of ["dropped", "taken"] as const) {
      expect(await checkSpec(use, FROM_THREE, next, "at # 11")).toEqual({
        counts: { kept: 0, dropped: 2 },
        outcome: expected.outcome,
      });
    }
  });

  it("converts a constant set of records, whose order the message of an earlier state shows", async () => {
    const next = "seen' = IF at = 1 THEN {part \\in Mixed : part # 9} ELSE Mixed = {}";
    const encodeValues = successorWorkerLauncher.encodeValues;
    const expected = await checkSpec("none", FROM_THREE, next, "TRUE", encodeValues);
    expect(expected.outcome.failure).toContain("[a |-> 1, c |-> {}]\nwith non-record\n9");
    for (const use of ["dropped", "taken"] as const) {
      expect(await checkSpec(use, FROM_THREE, next, "TRUE", encodeValues)).toEqual({
        counts: { kept: 2, dropped: 0 },
        outcome: expected.outcome,
      });
    }
  });

  it("isn't expanded early in a model with a constant function on Nat, which workers don't receive", async () => {
    const next = "seen' = {Same[at]}";
    const encodeValues = successorWorkerLauncher.encodeValues;
    const expected = await checkSpec("none", FROM_THREE, next, PRINTED_LAST, encodeValues);
    expect(await checkSpec("taken", FROM_THREE, next, PRINTED_LAST, encodeValues)).toEqual(
      expected,
    );
  });

  it.each([
    [
      "leaves tasks and throws errors that a note names once, in the order of the states",
      "late-notes.ts",
      ["swap: throw", "refuse: throw", "goLeft: immediate"],
      { kept: 14, dropped: 0 },
    ],
    [
      "exits, one of them with a code that fails the check",
      "exits.ts",
      [],
      { kept: 33, dropped: 1 },
    ],
  ])("%s", async (_title, file, shown, counts) => {
    const compiled = await compileTypeScriptFile(join(WORKERS, file));
    const options = { ...compiled, natives };
    const expected = await run("none", options);
    expect(expected.outcome.shown).toEqual(shown);
    for (const use of ["dropped", "taken"] as const) {
      expect(await run(use, options)).toEqual({ counts, outcome: expected.outcome });
    }
  });

  it("is expanded early in a model whose arguments hold a regular expression", async () => {
    const file = join(directory, "patterns.ts");
    writeFileSync(
      file,
      `let left = 0;
let right = 0;
class Rule {
  readonly pattern = /^(?:a|b)$/;
  readonly size: number;
  constructor(size: number) {
    this.size = size;
  }
}
export const goLeft = (rule: Rule) => {
  if (left < 6 && rule.pattern.test("a")) left += rule.size;
};
export const goRight = () => {
  if (right < 6) right += 1;
};
export const createRule = (size: 1 | 2): Rule => new Rule(size);
`,
    );
    const compiled = await compileTypeScriptFile(file);
    const options = { ...compiled, natives };
    const encodeValues = successorWorkerLauncher.encodeValues;
    const expected = await run("none", options, encodeValues);
    const expanded = await run("taken", options, encodeValues);
    expect(expanded.outcome).toEqual(expected.outcome);
    expect(expanded.counts.kept).toBeGreaterThan(0);
  });

  it("converts an argument whose constructor leaves a task, then throws, and runs again at its turn", async () => {
    const file = join(directory, "leaving-constructor.ts");
    writeFileSync(
      file,
      `let total = 0;
class Box {
  readonly value: number;
  constructor(value: number) {
    this.value = value;
    if (total === 1) setImmediate(() => {});
  }
}
export const put = (item: Box) => {
  total = Math.min(total + item.value, 3);
};
export const read = () => {
  if (total === 1) JSON.parse("null").key = total;
};
export const box = (value: 1 | 2): Box => new Box(value);
`,
    );
    const compiled = await compileTypeScriptFile(file);
    const options = { ...compiled, natives };
    const expected = await run("none", options);
    expect(expected.outcome.shown).toEqual(["put: immediate", "box: immediate"]);
    expect(expected.outcome.failure).toContain("TypeError: Cannot set properties of null");
    expect(await run("repeated", options)).toEqual({
      counts: { kept: 1, dropped: 1 },
      outcome: expected.outcome,
    });
  });

  it.each([
    ["runs a long loop", "() => {\n    total = spin(chosen);\n  }"],
    [
      "runs a long loop inside a try whose catch and finally change the state",
      `() => {
    try {
      total = spin(chosen);
    } catch {
      total = -1;
    } finally {
      ends += 1;
    }
  }`,
    ],
    [
      "runs a long loop in an async function after an await",
      `async () => {
    try {
      await null;
      total = spin(chosen);
    } catch {
      total = -1;
    } finally {
      ends += 1;
    }
  }`,
    ],
    [
      "runs short loops inside each other",
      `() => {
    let sum = chosen;
    for (let outer = 0; outer < 10; outer++) {
      for (let middle = 0; middle < 20; middle++) {
        for (let inner = 0; inner < 100; inner++) sum = (sum * 31 + inner) % 1009;
      }
    }
    total = 1 + sum;
  }`,
    ],
    [
      "runs a function that calls itself",
      `() => {
    total = 1 + fibonacci(20 + chosen);
  }`,
    ],
    [
      "runs callbacks inside each other",
      `() => {
    const items = Array.from({ length: 150 }, (_value, index) => index);
    const add = (all: number, first: number) =>
      (all + items.reduce((sum, second) => (sum * 31 + first + second) % 1009, 0)) % 1009;
    total = 1 + items.reduce(add, chosen);
  }`,
    ],
    [
      "runs a regular expression",
      `() => {
    total = /^(a+)+$/.test("a".repeat(12) + "b" + chosen) ? 1 : 2;
  }`,
    ],
    [
      "runs a loop that awaits",
      `async () => {
    let sum = chosen;
    for (let round = 0; round < 1000; round++) {
      await null;
      for (let inner = 0; inner < 20; inner++) sum = (sum * 31 + inner) % 1009;
    }
    total = 1 + sum;
  }`,
    ],
  ])("%s, which the search leaves and runs again at its turn", async (_title, act) => {
    const file = join(directory, "long-loop.ts");
    writeFileSync(
      file,
      `let chosen = 0;
let total = 0;
let ends = 0;
const spin = (seed: number) => {
  let sum = seed;
  for (let round = 0; round < seed * 50_000; round++) sum = (sum * 31 + round) % 1009;
  return sum;
};
const fibonacci = (count: number): number =>
  count < 2 ? count : fibonacci(count - 1) + fibonacci(count - 2);
export const begin = () => {
  if (chosen === 0) chosen = 1;
};
export const choose = (value: 2 | 3 | 4) => {
  if (chosen !== 1 || total === 0) return;
  chosen = value;
  total = 0;
};
const run = ${act};
export const act = () => {
  if (chosen !== 0 && total === 0) return run();
};
export const isFine = () => chosen !== 3 || total === 0;
`,
    );
    const compiled = await compileTypeScriptFile(file);
    const options = { ...compiled, natives };
    const expected = await run("none", options);
    expect(expected.outcome.status).toBe("invariant-violation");
    const left = await run("left", options);
    expect(left.outcome).toEqual(expected.outcome);
    expect([left.counts.dropped, left.counts.left]).toEqual([2, 2]);
  });

  it("asks the host for an answer before a long loop, and forgets the question", async () => {
    const file = join(directory, "asking-loop.ts");
    writeFileSync(
      file,
      `let chosen = 0;
let text = "";
export const choose = (value: 1 | 2 | 3) => {
  chosen = value;
};
export const write = () => {
  if (chosen === 1) text = "broken";
  if (text !== "" || chosen === 2) return;
  const shown = (chosen === 0 ? 5 : 5 + chosen).toLocaleString("de-DE");
  let sum = 0;
  for (let round = 0; round < 10 + chosen * 50_000; round++) sum = (sum * 31 + round) % 1009;
  text = shown + sum;
};
export const isFine = () => text !== "broken";
`,
    );
    const compiled = await compileTypeScriptFile(file);
    let learnedCount = 0;
    const options = {
      ...compiled,
      natives,
      learnKeys: (keys: readonly (Value | undefined)[]) => {
        learnedCount++;
        return compiled.learnKeys?.(keys) ?? compiled;
      },
    };
    const expected = await run("none", options);
    expect(expected.outcome.status).toBe("invariant-violation");
    const expectedCount = learnedCount;
    const left = await run("left", options);
    expect(left).toEqual({ counts: { kept: 2, dropped: 1, left: 1 }, outcome: expected.outcome });
    expect([expectedCount, learnedCount]).toEqual([0, 0]);
  });

  it.each([
    [
      "breaks an invariant",
      "export const isFine = () => left * right !== 3;",
      "invariant-violation",
      "",
    ],
    [
      "throws",
      `export const read = () => {
  if (left * right === 3) JSON.parse("null").key = left;
};`,
      "error",
      "TypeError: Cannot set properties of null (setting 'key')",
    ],
    [
      "runs code that tla-ts can't run",
      `export const load = () => {
  if (left * right === 3) void fetch("http://localhost/" + left);
};`,
      "error",
      "tla-ts can't run the host's fetch",
    ],
  ])("%s, where an earlier state does too", async (_title, stop, status, message) => {
    const file = join(directory, "stop.ts");
    writeFileSync(
      file,
      `let left = 0;
let right = 0;
export const goLeft = () => {
  if (left < 4) left += 1;
};
export const goRight = () => {
  if (right < 4) right += 1;
};
${stop}
`,
    );
    const compiled = await compileTypeScriptFile(file);
    const options = { ...compiled, natives };
    const expected = await run("none", options);
    expect(expected.outcome.status).toBe(status);
    expect(expected.outcome.failure ?? "").toContain(message);
    expect(expected.outcome.trace.at(-1)).toEqual(["3", "1"]);
    for (const use of ["dropped", "taken"] as const) {
      const expanded = await run(use, options);
      expect(expanded.outcome).toEqual(expected.outcome);
      expect(expanded.counts.kept).toBeGreaterThan(0);
      expect(expanded.counts.dropped > 0).toBe(status === "error");
    }
  });
});
