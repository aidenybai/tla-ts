import { expect, it } from "vite-plus/test";
import { simulate, type SimulationOutput } from "../../src/simulate";
import { loadStepCompiler } from "../../src/step-checks";

const HEAVY =
  "RECURSIVE Differs(_, _)\nDiffers(k, v) == IF k = 0 THEN n' # v ELSE \\A d \\in 1..3 : Differs(k - 1, v + d)\n";
const CONFIG = "INIT Init\nNEXT Next\nPROPERTY Prop\nINVARIANT Inv";

const run = async (body: string) => {
  const compiler = await loadStepCompiler({ preparedModules: undefined, maxSetSize: undefined });
  if (compiler === undefined) throw new TypeError("No compiler");
  const counts = { compiled: 0, held: 0, evaluated: 0 };
  const getOutput = (isCompiled: boolean) => {
    const outputs: SimulationOutput[] = [];
    const status = simulate({
      source: `---- MODULE M ----\nEXTENDS Naturals, Sequences, FiniteSets, TLC\nVARIABLES n, s\n${HEAVY}${body}\n====`,
      config: CONFIG,
      seed: 3n,
      traceDepth: 150,
      traceCount: 2n,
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
            compileChecks: (...input) => {
              const holds = compiler.compileChecks(...input);
              if (holds === undefined) return undefined;
              counts.compiled++;
              return (state, next) => {
                counts.evaluated++;
                const isHeld = holds(state, next);
                if (isHeld) counts.held++;
                return isHeld;
              };
            },
            compileSteps: () => undefined,
          }
        : undefined,
    });
    return { status, outputs };
  };
  return { counts, expected: getOutput(false), actual: getOutput(true) };
};

const CHECKED = "[][Differs(7, n + 100)]_<<n, s>>";

it("compiles the checks of a long simulation, with a recursive operator over primed variables", async () => {
  const result = await run(
    `Init == n = 0 /\\ s = <<>>\nNext == \\E d \\in 1..2 : n' = (n + d) % 50 /\\ s' = IF Len(s) < 4 THEN Append(s, [a |-> d, b |-> n]) ELSE <<>>\nProp == ${CHECKED}\nInv == \\A i \\in 1..Len(s) : s[i].a \\in 1..2`,
  );
  expect(result.actual).toEqual(result.expected);
  expect(result.counts.compiled).toBe(1);
  expect(result.counts.held).toBe(result.counts.evaluated);
  expect(result.counts.held).toBeGreaterThan(0);
});

it("reports a violation that the compiled checks find as the interpreter does", async () => {
  const result = await run(
    `Init == n = 0 /\\ s = {}\nNext == \\E d \\in 1..2 : n' = n + d /\\ s' = {n % 3}\nProp == ${CHECKED}\nInv == n < 180`,
  );
  expect(result.expected.status).not.toBe(0);
  expect(result.actual).toEqual(result.expected);
  expect(result.counts.held).toBeGreaterThan(0);
});

it("leaves an error to the interpreter", async () => {
  const result = await run(
    `Init == n = 0 /\\ s = {}\nNext == \\E d \\in 1..2 : n' = n + d /\\ s' = {n % 3}\nProp == ${CHECKED}\nInv == n < 180 \\/ <<1, 2>>[n] = 1`,
  );
  expect(result.expected.status).not.toBe(0);
  expect(result.actual).toEqual(result.expected);
  expect(result.counts.held).toBeGreaterThan(0);
});

it("evaluates a step whose set prints in the order it is written, which TLC's evaluation would sort", async () => {
  const result = await run(
    `Init == n = 0 /\\ s = {}\nNext == n' = n + 1 /\\ s' = {n + 1, n}\nProp == ${CHECKED} /\\ [][s' = {n, n + 1}]_n\nInv == n < 140`,
  );
  expect(result.expected.status).not.toBe(0);
  expect(result.actual).toEqual(result.expected);
  expect(result.counts.held).toBe(0);
});

it.each([
  ["prints", "PrintT(n)"],
  ["sets a register", "TLCSet(1, n)"],
  ["reads the level", 'TLCGet("level") >= 0'],
  ["draws a random element", "RandomElement({n, n + 1}) >= 0"],
])("keeps a property that %s in the interpreter", async (_name, effect) => {
  const result = await run(
    `Init == n = 0 /\\ s = {}\nNext == n' = (n + 1) % 50 /\\ s' = s\nProp == ${CHECKED}\nInv == ${effect}`,
  );
  expect(result.actual).toEqual(result.expected);
  expect(result.counts.compiled).toBe(0);
});

it("compiles the checks of a specification whose constraint reads the level", async () => {
  const result = await run(
    `Init == n = 0 /\\ s = {}\nNext == TLCGet("level") < 140 /\\ n' = (n + 1) % 50 /\\ s' = s\nProp == ${CHECKED}\nInv == n < 50`,
  );
  expect(result.actual).toEqual(result.expected);
  expect(result.counts.held).toBeGreaterThan(0);
});

it.each([
  ["prints", "PrintT(n)"],
  ["sets a register", "TLCSet(1, n)"],
  ["draws a random element", "RandomElement({n, n + 1}) >= 0"],
])("gives the same behaviors where the step %s", async (_name, effect) => {
  const result = await run(
    `Init == n = 0 /\\ s = {}\nNext == ${effect} /\\ \\E d \\in 1..2 : n' = (n + d) % 50 /\\ s' = s\nProp == ${CHECKED}\nInv == n < 50`,
  );
  expect(result.actual).toEqual(result.expected);
});
