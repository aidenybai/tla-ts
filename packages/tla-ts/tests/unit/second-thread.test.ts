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
Climb == x < 60 /\\ x' = x + 1 /\\ UNCHANGED <<y, z>>
Fair == Init /\\ [][Next]_<<x, y, z>> /\\ WF_<<x, y, z>>(Next) /\\ SF_<<x, y, z>>(Climb)
====`;

const CASES: [string, string, string][] = [
  ["every state", "Move \\/ UNCHANGED <<x, y, z>>", "Cardinality(z) <= 5"],
  ["a broken invariant", "Move", "~(x = 50 /\\ y = 31 /\\ z = {1, 3})"],
  ["a deadlock", "~(x = 47 /\\ y = 40) /\\ Move", "TRUE"],
  ["an invariant that fails to evaluate", "Move", "x + y < 90 \\/ 1 \\div (95 - x - y) # 7"],
  ["a next state that fails to evaluate", "Move /\\ (x + y < 88 \\/ <<1>>[x + y] = 1)", "TRUE"],
];

const NEXT = "Move \\/ UNCHANGED <<x, y, z>>";

const PROPERTIES: [string, string, string][] = [
  ["a property that holds", NEXT, "(x = 7) ~> (x = 60)"],
  ["a property that holds in every suffix", NEXT, "(<>[](x = 60)) /\\ [](x = 3 => <>(x > 20))"],
  ["a broken property", NEXT, "(x = 7) ~> (z = {1})"],
  ["a property of steps", NEXT, "[]<><<x' # x>>_x \\/ <>[](x = 60)"],
  ["a property that fails to evaluate", NEXT, "[]<>(x + y < 50 \\/ 1 \\div (55 - x - y) # 7)"],
];

const getProgram = (failure: string, invariant: string) =>
  `let items: number[] = []; let total = 0; const seen = new Map<string, number>();
export const push = (item: 0 | 1 | 2) => { if (items.length < 4) items = [...items, item]; };
export const count = (key: "a" | "b") => { seen.set(key, items.filter((item) => item > 1).length); };
export const add = () => { ${failure} total = items.reduce((sum, item) => (sum + item) % 5, total); };
export const isSound = () => ${invariant};
`;

const PROGRAMS: [string, string, string][] = [
  ["every state", "", "items.length <= 4"],
  ["a broken invariant", "", "!(total === 4 && items.length === 4 && seen.get('a') === 2)"],
  [
    "an action that throws",
    "if (total === 3 && items.length === 4 && seen.get('b') === 2) throw new Error('late');",
    "true",
  ],
];

const GROWING = `---- MODULE M ----
EXTENDS Integers, FiniteSets
VARIABLES sent, x, y, z
Init == sent = {} /\\ x = 0 /\\ y = 0 /\\ z = 0
Next == \\/ x < 90 /\\ x' = x + 1 /\\ UNCHANGED <<sent, y, z>>
        \\/ y < 60 /\\ y' = y + 1 /\\ UNCHANGED <<sent, x, z>>
        \\/ z < 60 /\\ z' = z + 1 /\\ UNCHANGED <<sent, x, y>>
        \\/ GUARD_HERE /\\ sent' = sent \\cup {[from |-> y, to |-> "all"]} /\\ UNCHANGED <<x, y, z>>
        \\/ UNCHANGED <<sent, x, y, z>>
Inv == INVARIANT_HERE
====`;

const GROWING_SPECS: [string, string, string][] = [
  ["records found late", "x = 85 /\\ y = z /\\ y % 20 = 1", "Cardinality(sent) <= 5"],
  ["a broken invariant after late records", "x = 70 /\\ y = 60", "~(sent # {} /\\ x = 75)"],
  ["a broken invariant of a late state", "FALSE", "~(x = 88 /\\ y = 41 /\\ z = 42)"],
];

const run = (isSecondThreadUsed: boolean, file = "M.tla", workers = 1, rules = "1") => {
  const result = spawnSync(
    process.execPath,
    [CLI, "-workers", String(workers), "-fp", "0", "-seed", "1", "-noTE", file],
    {
      cwd: DIRECTORY,
      encoding: "utf8",
      timeout: 60_000,
      env: {
        ...process.env,
        NODE_DEBUG: "worker",
        TLA_TS_RULES: rules,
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

  it.each(PROPERTIES)("reports %s as one thread does", (_name, next, property) => {
    const spec = getSpec(next, "TRUE").replace("====", `Property == ${property}\n====`);
    writeFileSync(join(DIRECTORY, "M.tla"), spec.replaceAll("60", "35"));
    writeFileSync(join(DIRECTORY, "M.cfg"), "SPECIFICATION Fair\nPROPERTY Property\n");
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
    expect(result.lines).toEqual(expected.lines);
    expect(result.status).toBe(expected.status);
    expect(result.lines.join("\n")).toMatch(/\d+ states generated/);
  });

  it.each(GROWING_SPECS)("counts the states once with %s", (_name, guard, invariant) => {
    const spec = GROWING.replace("GUARD_HERE", guard).replace("INVARIANT_HERE", invariant);
    writeFileSync(join(DIRECTORY, "M.tla"), spec);
    writeFileSync(
      join(DIRECTORY, "M.cfg"),
      "INIT Init\nNEXT Next\nINVARIANT Inv\nCHECK_DEADLOCK FALSE\n",
    );
    const expected = run(false);
    expect(expected.lines.join("\n")).toMatch(/\d+ states generated/);
    for (const result of [run(true), run(false, "M.tla", 4), run(false, "M.tla", 4, "0")]) {
      expect(result.lines).toEqual(expected.lines);
      expect(result.status).toBe(expected.status);
    }
  });
});
