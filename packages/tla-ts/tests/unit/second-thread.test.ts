import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vite-plus/test";

const CLI = join(import.meta.dirname, "../../dist/cli.js");
const DIRECTORY = mkdtempSync(join(tmpdir(), "tla-ts-second-thread-"));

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

const getProgram = (failure: string, invariant: string) =>
  `let items: number[] = []; let total = 0; const seen = new Map<string, number>();
export const push = (item: 0 | 1 | 2 | 3) => { if (items.length < 4) items = [...items, item]; };
export const count = (key: "a" | "b") => { seen.set(key, items.filter((item) => item > 1).length); };
export const add = () => { ${failure} total = items.reduce((sum, item) => (sum + item) % 7, total); };
export const isSound = () => ${invariant};
`;

const PROGRAMS: [string, string, string][] = [
  ["every state", "", "items.length <= 4"],
  ["a broken invariant", "", "!(total === 6 && items.length === 4 && seen.get('a') === 3)"],
  [
    "an action that throws",
    "if (total === 5 && items.length === 4 && seen.get('b') === 2) throw new Error('late');",
    "true",
  ],
];

const run = (isSecondThreadUsed: boolean, file = "M.tla") => {
  const result = spawnSync(
    process.execPath,
    [CLI, "-workers", "1", "-fp", "0", "-seed", "1", "-noTE", file],
    {
      cwd: DIRECTORY,
      encoding: "utf8",
      env: {
        ...process.env,
        NODE_DEBUG: "worker",
        TLA_TS_RULES: "1",
        TLA_TS_SECOND_THREAD: isSecondThreadUsed ? "1" : "0",
      },
    },
  );
  return {
    status: result.status,
    lines: result.stdout
      .split("\n")
      .filter((line) => !/^(?:Running|Starting|Finished|Progress)|\d\d:\d\d:\d\d/.test(line)),
    threads: result.stderr.split("instantiating Worker").length - 1,
  };
};

afterAll(() => {
  rmSync(DIRECTORY, { recursive: true });
});

describe("a second thread for one worker", () => {
  it.each(CASES)("reports %s as one thread does", (_name, next, invariant) => {
    writeFileSync(join(DIRECTORY, "M.tla"), getSpec(next, invariant));
    writeFileSync(join(DIRECTORY, "M.cfg"), "INIT Init\nNEXT Next\nINVARIANT Inv\n");
    const expected = run(false);
    const result = run(true);
    expect(result.threads).toBe(expected.threads + 1);
    expect(result.lines).toEqual(expected.lines);
    expect(result.status).toBe(expected.status);
    expect(result.lines.join("\n")).toMatch(/\d+ states generated/);
  });

  it.each(PROGRAMS)("reports %s of a program as one thread does", (_name, failure, invariant) => {
    writeFileSync(join(DIRECTORY, "P.ts"), getProgram(failure, invariant));
    const expected = run(false, "P.ts");
    const result = run(true, "P.ts");
    expect(result.threads).toBeGreaterThan(expected.threads);
    expect(result.lines).toEqual(expected.lines);
    expect(result.status).toBe(expected.status);
    expect(result.lines.join("\n")).toMatch(/\d+ states generated/);
  });
});
