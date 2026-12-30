import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { compileTypeScriptFile } from "../../src/cli/typescript";
import { parseConfig } from "../../src/config";
import { createTracingEnvironment } from "../../src/evaluate";
import { natives } from "../../src/js-tla-native";
import { check } from "../../src/parallel";
import { parseModule } from "../../src/parser";
import { createCheckEnvironment, createSearch, reportStartup } from "../../src/search";
import { counts } from "../../src/step-engine/engine";
import { forEachSuccessor, getInitialStates, listFinishedSuccessors } from "../../src/successors";
import { type ListFinished, walkSuccessors } from "../../src/tlc/replay";
import { formatValue, type Value } from "../../src/values";

const STATE = [0, 0];

const createStep = (next: string) => {
  const environment = createCheckEnvironment(
    parseConfig("INIT Init\nNEXT Next"),
    {
      source: `---- MODULE M ----
EXTENDS Naturals, TLC
VARIABLES x, y
Stop == Assert(FALSE, "stop")
RECURSIVE Dive(_)
Dive(n) == IF n = 0 THEN 0 ELSE 1 + Dive(n - 1)
Init == x = 0 /\\ y = 0
Next == ${next}
====`,
    },
    () => {},
  ).specification.environment;
  const body = environment.definitions.get("Next@M")?.body;
  if (body === undefined) throw new Error("the model has no next-state relation");
  return { environment, body };
};

const replay = (next: string, isListing: boolean) => {
  const step = createStep(next);
  const tracing = createTracingEnvironment(step.environment);
  const successors: string[] = [];
  let finished = 0;
  let message: string | undefined;
  const listFinished: ListFinished = (expression, scope) => {
    const listed = listFinishedSuccessors(expression, STATE, step.environment, scope);
    if (listed !== undefined) finished++;
    return listed;
  };
  try {
    walkSuccessors(
      { expression: step.body, scope: undefined },
      -1,
      STATE,
      tracing,
      (state) => successors.push(state.map((value) => formatValue(value)).join(" ")),
      undefined,
      undefined,
      isListing ? listFinished : undefined,
    );
  } catch (error) {
    message = String(error);
  }
  const frames = tracing.callStack.expressions.map((expression) => expression.location.range);
  return { successors, message, frames, finished };
};

describe("a replay that lists the finished steps", () => {
  it.each([
    ["x' = 1 /\\ (y' = 2 \\/ y' = 0 \\/ y' = 1)", 1, ["1 2", "1 0", "1 1"]],
    ["\\E i \\in 1..3 : x' = i /\\ y' = 0", 3, ["1 0", "2 0", "3 0"]],
    [
      "\\E i \\in 1..5 : \\E j \\in {30, 20, 10} : x' = i /\\ y' = j /\\ (i + j = 23 => Stop)",
      7,
      ["1 10", "1 20", "1 30", "2 10", "2 20", "2 30", "3 10"],
    ],
    ["\\E i \\in 1..3 : x' = i /\\ (y' = 1 \\/ (i = 2 /\\ Stop /\\ y' = 2))", 1, ["1 1", "2 1"]],
    ["(\\E i \\in 1..3 : x' = i /\\ y' = 0) /\\ (x' = 2 => Stop)", 0, ["1 0"]],
    ["y' = 2 /\\ \\E i \\in 1..3 : y' = i /\\ x' = i /\\ (i = 2 => Stop)", 0, []],
    ["\\E i \\in 1..3 : y' = 0 /\\ (i = 3 \\/ (i < 3 /\\ x' = i))", 2, ["1 0", "2 0"]],
  ])("fails as one that traces every step does: %s", (next, finished, successors) => {
    const listed = replay(next, true);
    expect(listed).toEqual({ ...replay(next, false), finished });
    expect(listed.successors).toEqual(successors);
  });

  it.each(["Stop", "Dive(1000000) = 0", "PrintT(x)[1]"])(
    "leaves a step that ends in %s to the trace",
    (failure) => {
      const step = createStep(`x' = 1 /\\ y' = 1 /\\ ${failure}`);
      expect(listFinishedSuccessors(step.body, STATE, step.environment)).toBeUndefined();
    },
  );
});

const checkUntil = async (stop: string) => {
  const runtime = "---- MODULE Runtime ----\n====";
  const result = await check({
    source: `---- MODULE M ----
EXTENDS Naturals, TLC, Runtime
VARIABLE x
Known == [a |-> 0]
Init == x = 0
Next == \\E i \\in 1..3 :
  /\\ [Known EXCEPT
      !.first = i].a = 0
  /\\ \\/ x' = i
     \\/ /\\ [Known EXCEPT
            !.second = i].a = 0
        /\\ i = 2 => [Known EXCEPT
            !.third = i].a = 0 /\\ ${stop}
        /\\ x' = i + 3
====`,
    config: "INIT Init\nNEXT Next",
    preparedModules: [
      {
        name: "Runtime",
        text: runtime,
        tokens: [],
        module: parseModule(runtime),
        levels: undefined,
      },
    ],
  });
  return {
    failure: result.failure?.message,
    warnedLines: result.failure?.trailingOutput?.map((line) =>
      typeof line !== "string" && line.kind === "warning"
        ? /line (\d+)/.exec(line.text)?.[1]
        : line,
    ),
  };
};

describe("warns once for each evaluation of a step that stops after a successor", () => {
  it.each([
    ['Assert(FALSE, "put throws: Error: full")', "put throws: Error: full"],
    [
      'Assert(FALSE, "tla-ts can\'t construct a value whose constructor throws: full")',
      "tla-ts can't construct a value whose constructor throws: full",
    ],
    ["x[1] = 0", "A non-function (an integer) was applied as a function."],
  ])("%s", async (stop, message) => {
    const outcome = await checkUntil(stop);
    expect(outcome.failure).toContain(message);
    expect(outcome.warnedLines).toEqual(["7", "10", "7", "10", "12"]);
  });
});

const NATIVE_IN_REPLAY = ["ActionCall", "FaultActionOf", "ProgramCallCode"];

const compileProgram = async (source: string) => {
  const directory = mkdtempSync(join(tmpdir(), "tla-ts-finished-"));
  try {
    const file = join(directory, "program.ts");
    writeFileSync(file, source);
    return await compileTypeScriptFile(file);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
};

describe("a replay that lists the finished calls of a TypeScript program", () => {
  it("builds the arguments as the full trace does, through no native hook", async () => {
    const compiled = await compileProgram(`let total = 0;
class Box {
  readonly value: number;
  constructor(value: number) {
    this.value = value;
    if (total === 1) setImmediate(() => {});
  }
}
export const put = (item: { inner: Box; flag: boolean }) => {
  total = Math.min(total + item.inner.value, 3);
};
export const fill = (pair: [Box, 1 | 2]) => {
  total = Math.min(total + pair[1], 3);
};
export const isSmall = (pair: [Box, 1 | 2]) => total + pair[1] < 9;
export const box = (value: 1): Box => new Box(value);
`);
    const config = parseConfig(compiled.config);
    const created = createCheckEnvironment(config, { ...compiled, natives }, () => {});
    const specification = created.specification;
    const environment = specification.environment;
    reportStartup(specification, config, undefined);
    const spec = createSearch(
      config,
      environment,
      created,
      undefined,
      specification.moduleOperators,
    ).spec;
    const init = spec.init;
    const next = spec.next;
    if (init === undefined || next === undefined) throw new Error("the program has no step");
    const run = (visit: (state: Value[]) => Value[][] | undefined, state: Value[]) => {
      const tasks: string[] = [];
      environment.runtime.onTaskLeft = (binding, task) => tasks.push(`${binding}: ${task}`);
      counts.entries.clear();
      const successors = visit(state)?.map((values) => values.map((value) => formatValue(value)));
      return { successors, tasks, hooks: [...counts.entries.keys()] };
    };
    const search = (state: Value[]) => {
      const successors: Value[][] = [];
      forEachSuccessor(
        next,
        state,
        environment,
        (successor) => {
          successors.push(successor.state);
          return false;
        },
        spec.scope,
      );
      return successors;
    };
    const trace = (state: Value[]) => {
      const successors: Value[][] = [];
      walkSuccessors(
        { expression: next, scope: spec.scope },
        -1,
        state,
        createTracingEnvironment(environment),
        (successor) => successors.push(successor),
      );
      return successors;
    };
    const state = search(getInitialStates(init, environment, spec.scope)[0])[0];
    expect(run(search, state).hooks).toEqual(expect.arrayContaining(["Convert", "ConvertedStep"]));
    const traced = run(trace, state);
    const listed = run(
      (from) => listFinishedSuccessors(next, from, environment, spec.scope),
      state,
    );
    expect(traced.tasks).toContain("box: immediate");
    expect(listed.tasks).toEqual(traced.tasks);
    expect(listed.successors).toEqual(traced.successors);
    expect(listed.hooks.filter((hook) => !NATIVE_IN_REPLAY.includes(hook))).toEqual([]);
  });
});
