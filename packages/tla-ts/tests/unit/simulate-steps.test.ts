import { expect, it } from "vite-plus/test";
import { simulate, type SimulationOutput } from "../../src/simulate";
import { loadStepCompiler } from "../../src/step-checks";

const SLOW =
  "RECURSIVE Slow(_)\nSlow(k) == IF k = 0 THEN TRUE ELSE \\A d \\in 1..3 : Slow(k - 1)\n";

interface Simulated {
  body: string;
  config?: string;
  traceDepth?: number;
  traceCount?: bigint;
  workers?: number;
  isContinued?: boolean;
}

const run = async (options: Simulated) => {
  const compiler = await loadStepCompiler({ preparedModules: undefined, maxSetSize: undefined });
  if (compiler === undefined) throw new TypeError("No compiler");
  const counts = { compiled: 0, expanded: 0 };
  const getOutput = (isCompiled: boolean) => {
    const outputs: SimulationOutput[] = [];
    const status = simulate({
      source: `---- MODULE M ----\nEXTENDS Integers, Sequences, FiniteSets, TLC\nVARIABLES n, s\nvars == <<n, s>>\n${SLOW}${options.body}\n====`,
      config: options.config ?? "INIT Init\nNEXT Next",
      seed: 3n,
      traceDepth: options.traceDepth ?? 40,
      traceCount: options.traceCount ?? 60n,
      workers: options.workers,
      isContinued: options.isContinued,
      aril: 0n,
      isGenerating: false,
      scheduler: "random",
      onSimulation: (output) => {
        if (output.kind !== "message" || !output.message.includes("generated at")) {
          outputs.push(output);
        }
      },
      stepCompiler: isCompiled
        ? {
            compileChecks: () => undefined,
            compileSteps: (...input) => {
              const steps = compiler.compileSteps(...input);
              if (steps === undefined) return undefined;
              counts.compiled++;
              return {
                ...steps,
                expand: (action, level) => {
                  counts.expanded++;
                  return steps.expand(action, level);
                },
              };
            },
          }
        : undefined,
    });
    return { status, outputs };
  };
  return { counts, expected: getOutput(false), actual: getOutput(true) };
};

const STEPS =
  "Init == n \\in 0..2 /\\ s = <<>>\nAdd(d) == Slow(5) /\\ n' = (n + d) % 90 /\\ s' = s\nPush == Len(s) < 4 /\\ s' = Append(s, [a |-> n, b |-> {n, 1}]) /\\ n' = n\nDrop == s # <<>> /\\ s' = Tail(s) /\\ n' = n\nNext == (\\E d \\in 1..2 : Add(d)) \\/ Push \\/ Drop";

it.each([1, 3])("takes the same steps compiled, with %i workers", async (workers) => {
  const result = await run({ body: STEPS, workers });
  expect(result.actual).toEqual(result.expected);
  expect(result.counts.expanded).toBeGreaterThan(0);
});

it.each([
  ["an invariant", "Inv == n < 52", "INVARIANT Inv"],
  ["an action property", "Prop == [][n' # 52]_vars", "PROPERTY Prop"],
  ["a temporal property", "Prop == []<>(n < 36)", "SPECIFICATION Spec\nPROPERTY Prop"],
  ["an invariant whose evaluation fails", "Inv == n < 52 \\/ <<1>>[n] = 1", "INVARIANT Inv"],
])("reports a violation of %s as the interpreter does", async (_name, check, config) => {
  const spec = "Spec == Init /\\ [][Next]_vars /\\ WF_vars(Next)";
  const start = config.startsWith("SPECIFICATION") ? "" : "INIT Init\nNEXT Next\n";
  const result = await run({
    body: `${STEPS}\n${spec}\n${check}`,
    config: `${start}${config}`,
    traceCount: 1000n,
  });
  expect(result.expected.status).not.toBe(0);
  expect(result.actual).toEqual(result.expected);
  expect(result.counts.expanded).toBeGreaterThan(0);
});

it("goes on after violations as the interpreter does", async () => {
  const result = await run({
    body: `${STEPS}\nInv == n < 48`,
    config: "INIT Init\nNEXT Next\nINVARIANT Inv",
    isContinued: true,
  });
  expect(result.actual).toEqual(result.expected);
  expect(result.counts.expanded).toBeGreaterThan(0);
});

it.each(["TRUE", "FALSE"])(
  "ends a behavior without a next step, CHECK_DEADLOCK %s",
  async (check) => {
    const result = await run({
      body: "Init == n \\in 0..9 /\\ s = <<>>\nNext == Slow(5) /\\ n < 30 /\\ \\E d \\in 1..3 : n' = n + d /\\ s' = <<d>>",
      config: `INIT Init\nNEXT Next\nCHECK_DEADLOCK ${check}`,
      traceCount: 200n,
    });
    expect(result.actual).toEqual(result.expected);
    expect(result.counts.compiled > 0).toBe(check === "FALSE");
  },
);

it("keeps to the constraints, which may read the level", async () => {
  const result = await run({
    body: `${STEPS}\nCon == n # 7 /\\ TLCGet("level") < 30\nStep == n' # n + 2 \\/ n < 20`,
    config: "INIT Init\nNEXT Next\nCONSTRAINT Con\nACTION_CONSTRAINT Step\nCHECK_DEADLOCK FALSE",
  });
  expect(result.actual).toEqual(result.expected);
  expect(result.counts.expanded).toBeGreaterThan(0);
});

it("counts the length of behaviors that stutter as the interpreter does", async () => {
  const result = await run({
    body: `${STEPS}\nIdle == n % 3 = 0 /\\ UNCHANGED vars\nMove == Next \\/ Idle\nSpec == Init /\\ [][Move]_vars /\\ WF_vars(Next) /\\ SF_vars(Push)\nProp == []<>(ENABLED Next)`,
    config: "SPECIFICATION Spec\nPROPERTY Prop",
  });
  expect(result.actual).toEqual(result.expected);
  expect(result.counts.expanded).toBeGreaterThan(0);
});

it("compiles a property of an instance whose substitution the interpreter has read", async () => {
  const result = await run({
    body: `${STEPS}\n---- MODULE Inner ----\nVARIABLE half\nMoves == [][half' # half]_half\n====\nMapped == INSTANCE Inner WITH half <- [k \\in 0..1 |-> n + k]\nProp == Mapped!Moves`,
    config: "INIT Init\nNEXT Next\nPROPERTY Prop",
  });
  expect(result.actual).toEqual(result.expected);
  expect(result.counts.expanded).toBeGreaterThan(0);
});

it("compiles a recursive function that the steps only apply", async () => {
  const result = await run({
    body: "Fn[k \\in 0..9] == IF k = 0 THEN 1 ELSE (Fn[k - 1] * k + 1) % 7\nInit == n = 0 /\\ s = <<>>\nNext == Slow(5) /\\ \\E d \\in 1..2 : n' = (n + d + Fn[n % 10]) % 50 /\\ s' = <<Fn[d]>>",
  });
  expect(result.actual).toEqual(result.expected);
  expect(result.counts.expanded).toBeGreaterThan(0);
});

it.each([
  ["prints", "PrintT(n)"],
  ["sets a register", "TLCSet(1, n)"],
  ["draws a random element", "RandomElement({n, n + 1}) >= 0"],
])("leaves a step that %s to the interpreter", async (_name, effect) => {
  const result = await run({
    body: `Init == n = 0 /\\ s = <<>>\nNext == Slow(5) /\\ ${effect} /\\ \\E d \\in 1..2 : n' = (n + d) % 50 /\\ s' = s`,
  });
  expect(result.actual).toEqual(result.expected);
  expect(result.counts.compiled).toBe(0);
});
