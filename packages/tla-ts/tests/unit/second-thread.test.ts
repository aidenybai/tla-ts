import { join } from "node:path";
import threads from "node:worker_threads";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

vi.hoisted(() => {
  process.env.TLA_TS_RULES = "1";
  process.env.TLA_TS_SECOND_THREAD = "1";
});

const tlaTs: typeof import("../../src") = await import(
  join(import.meta.dirname, "../../dist/index.js")
);

const getSpec = (next: string, invariant: string) =>
  `---- MODULE M ----
EXTENDS Integers, FiniteSets, Sequences
VARIABLES x, y, z
Init == x = 0 /\\ y = 0 /\\ z = {}
Move == \\/ x < 60 /\\ x' = x + 1 /\\ UNCHANGED <<y, z>>
        \\/ y < 60 /\\ y' = y + 1 /\\ UNCHANGED <<x, z>>
        \\/ x > y /\\ \\E e \\in 1..5: z' = z \\cup {e} /\\ UNCHANGED <<x, y>>
Next == ${next}
Inv == ${invariant}
====`;

const CASES: [string, string, string][] = [
  ["every state", "Move \\/ UNCHANGED <<x, y, z>>", "Cardinality(z) <= 5"],
  ["a broken invariant", "Move", "~(x = 50 /\\ y = 31 /\\ z = {1, 3})"],
  ["a deadlock", "~(x = 47 /\\ y = 40) /\\ Move", "TRUE"],
  ["an invariant that fails to evaluate", "Move", "x + y < 90 \\/ 1 \\div (95 - x - y) # 7"],
  ["a next state that fails to evaluate", "Move /\\ (x + y < 88 \\/ <<1>>[x + y] = 1)", "TRUE"],
];

const run = (next: string, invariant: string) =>
  tlaTs.check({
    source: getSpec(next, invariant),
    config: "INIT Init\nNEXT Next\nINVARIANT Inv",
    seed: 1n,
  });

const runOnOneThread = (next: string, invariant: string) => {
  const getBuiltinModule = process.getBuiltinModule;
  vi.spyOn(process, "getBuiltinModule").mockImplementation((id: string) =>
    id === "node:worker_threads" ? undefined : getBuiltinModule(id),
  );
  return run(next, invariant);
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe("a second thread for one worker", () => {
  it.each(CASES)("reports %s as one thread does", async (_name, next, invariant) => {
    const startThread = vi.spyOn(threads, "Worker");
    const result = await run(next, invariant);
    expect(startThread).toHaveBeenCalledTimes(1);
    const expected = await runOnOneThread(next, invariant);
    expect(startThread).toHaveBeenCalledTimes(1);
    expect(result).toEqual(expected);
    expect(result.distinctStates).toBeGreaterThan(5000);
  });
});
