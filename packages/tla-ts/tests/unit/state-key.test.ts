import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vite-plus/test";

const IS_RULED = true;
const IS_INTERPRETED = false;

const CLI = join(import.meta.dirname, "../../dist/cli.js");
const DIRECTORY = mkdtempSync(join(tmpdir(), "tla-ts-state-key-"));

const getSpec = (init: string, next: string) =>
  `---- MODULE M ----
EXTENDS Integers, FiniteSets, Sequences, TLC
CONSTANTS a, b, c, d, u, w
VARIABLES x, n
P == {a, b, c}
V == {u, w}
Sym == Permutations(P) \\cup Permutations(V)
View == <<n, IF n > 2 THEN {} ELSE x>>
Init == n = 0 /\\ x = ${init}
Next == n < 4 /\\ n' = n + 1 /\\ ${next}
====`;

const CASES: [string, string, string, number][] = [
  ["a model value", "a", "x' \\in P", 5],
  [
    "functions of model values",
    "[p \\in P |-> 0]",
    "\\E p \\in P: x' = [x EXCEPT ![p] = @ + n]",
    10,
  ],
  ["sets of model values", "{}", "\\E p \\in P: x' = x \\cup {p}", 10],
  ["sequences", "<<>>", "\\E p \\in P \\cup V: x' = Append(x, p)", 112],
  [
    "records of several shapes",
    "{}",
    '\\/ \\E p \\in P: x\' = x \\cup {[type |-> "one", from |-> p, at |-> n]} \\/ \\E v \\in V: x\' = x \\cup {[type |-> "two", val |-> v]}',
    96,
  ],
  [
    "numbers or model values",
    "[p \\in P |-> 0]",
    "\\E p \\in P, v \\in V \\cup {n}: x' = [x EXCEPT ![p] = v]",
    43,
  ],
  ["maps", "<<>>", "\\E p \\in P: \\E v \\in V: x' = (p :> v) @@ x", 15],
  [
    "maps in sets of sequences",
    "{}",
    "\\E p, q \\in P: \\E v \\in V: x' = x \\cup {<<p :> v, {p, q}, [m \\in {q} |-> <<v, p>>]>>}",
    485,
  ],
];

const getPartialSpec = (values: string) =>
  `---- MODULE M ----
EXTENDS Integers, FiniteSets, Sequences, TLC
CONSTANTS a, b, c, d, u, w
VARIABLES held, near, last, log
P == {${values}}
Sym == Permutations(P)
View == <<held, near, last>>
Init == held = [p \\in P |-> 0] /\\ near = [p \\in P |-> {}] /\\ last = {} /\\ log = <<>>
Hold(p) == held[p] < 1 /\\ held' = [held EXCEPT ![p] = @ + 1] /\\ UNCHANGED <<near, last, log>>
Meet(p, q) == p # q /\\ near' = [near EXCEPT ![p] = {q}] /\\ UNCHANGED <<held, last, log>>
Mark(p) == last' = {p} /\\ UNCHANGED <<held, near, log>>
Swap(p, q) == p # q /\\ last = {p} /\\ last' = {q} /\\ held' = [held EXCEPT ![q] = 0] /\\ UNCHANGED <<near, log>>
Note(p) == Len(log) < 1 /\\ log' = Append(log, p) /\\ UNCHANGED <<held, near, last>>
Next == \\E p, q \\in P: Hold(p) \\/ Meet(p, q) \\/ Mark(p) \\/ Swap(p, q) \\/ Note(p)
====`;

const run = (isRuled: boolean, setting: string) => {
  writeFileSync(
    join(DIRECTORY, "M.cfg"),
    `INIT Init\nNEXT Next\nCONSTANTS a = a b = b c = c d = d u = u w = w\nCHECK_DEADLOCK FALSE\n${setting}\n`,
  );
  const result = spawnSync(
    process.execPath,
    [CLI, "-workers", "1", "-fp", "0", "-seed", "1", "-noTE", "M.tla"],
    {
      cwd: DIRECTORY,
      encoding: "utf8",
      env: { ...process.env, TLA_TS_RULES: isRuled ? "1" : "0" },
    },
  );
  return [
    result.status,
    /(\d+) distinct states found, 0 states/.exec(result.stdout)?.[1],
    /based on the actual fingerprints: *val = (\S+)/.exec(result.stdout)?.[1],
  ];
};

afterAll(() => {
  rmSync(DIRECTORY, { recursive: true });
});

describe("the key of a state", () => {
  it.each(CASES)("is the same for the images of %s", (_name, init, next, states) => {
    writeFileSync(join(DIRECTORY, "M.tla"), getSpec(init, next));
    expect(run(IS_RULED, "SYMMETRY Sym").slice(0, 2)).toEqual([0, String(states)]);
    for (const setting of ["SYMMETRY Sym", "VIEW View", "SYMMETRY Sym\nVIEW View"]) {
      const generated = run(IS_INTERPRETED, setting);
      expect(generated.slice(0, 2)).toEqual([0, expect.any(String)]);
      expect(run(IS_RULED, setting)).toEqual(generated);
    }
  });

  it.each(["a, b", "a, b, c", "a, b, c, d"])(
    "is the same when a step of {%s} leaves variables unchanged",
    (values) => {
      writeFileSync(join(DIRECTORY, "M.tla"), getPartialSpec(values));
      for (const setting of ["SYMMETRY Sym", "SYMMETRY Sym\nVIEW View"]) {
        const generated = run(IS_INTERPRETED, setting);
        expect(generated.slice(0, 2)).toEqual([0, expect.any(String)]);
        expect(run(IS_RULED, setting)).toEqual(generated);
      }
    },
  );
});
