import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vite-plus/test";

const CLI = join(import.meta.dirname, "../../dist/cli.js");
const DIRECTORY = mkdtempSync(join(tmpdir(), "tla-ts-record-masks-"));

const getSpec = (init: string, next: string, invariant: string) =>
  `---- MODULE M ----
EXTENDS Integers, FiniteSets, TLC
CONSTANTS a, b, c, u, w, None
VARIABLES sent, mark, step
P == {a, b, c}
V == {u, w}
Sym == Permutations(P) \\cup Permutations(V)
Send(m) == sent' = sent \\cup {m}
Init == sent = {} /\\ mark = ${init} /\\ step = 0
Next == ${next}
Inv == ${invariant}
====`;

const VOTES = [
  'step < 3 /\\ step\' = step + 1 /\\ Send([type |-> "ask", at |-> step]) /\\ UNCHANGED mark',
  '\\E p \\in P, n \\in 0..2: TEST_ASK /\\ mark[p] = 0 /\\ mark\' = [mark EXCEPT ![p] = 1] /\\ Send([type |-> "vote", from |-> p, at |-> n, value |-> IF n = 0 THEN 0 ELSE None]) /\\ UNCHANGED step',
  '\\E p \\in P, n \\in 0..2, v \\in V: TEST_VOTE /\\ mark[p] = 1 /\\ mark\' = [mark EXCEPT ![p] = 2] /\\ Send([type |-> "done", from |-> p, at |-> n, value |-> v]) /\\ UNCHANGED step',
]
  .map((action) => `\\/ ${action}`)
  .join("\n        ");

interface RecordCase {
  name: string;
  init: string;
  next: string;
  invariant: string;
  tests: [string, string][];
  status: number;
}

const CASES: RecordCase[] = [
  {
    name: "fields that hold a number or a model value",
    init: "[p \\in P |-> 0]",
    next: VOTES,
    invariant:
      "\\A n \\in 0..2: COUNT_VOTE <= 3 /\\ COUNT_NONE <= 3 /\\ COUNT_DONE <= 3 /\\ (COUNT_ZERO = 0 \\/ n = 0)",
    tests: [
      ["TEST_ASK", '\\E m \\in sent: m.type = "ask" /\\ m.at = n'],
      ["TEST_VOTE", '\\E m \\in sent: m.type = "vote" /\\ m.from = p /\\ n = m.at'],
      ["COUNT_VOTE", 'Cardinality({m \\in sent: m.type = "vote" /\\ m.at = n})'],
      ["COUNT_NONE", 'Cardinality({m \\in sent: m.type = "vote" /\\ m.value = None})'],
      ["COUNT_DONE", 'Cardinality({m \\in sent: m.type = "done" /\\ m.value = u /\\ m.at = n})'],
      ["COUNT_ZERO", 'Cardinality({m \\in sent: m.type = "vote" /\\ m.value = 0 /\\ m.at = n})'],
    ],
    status: 0,
  },
  {
    name: "a broken invariant",
    init: "[p \\in P |-> 0]",
    next: VOTES,
    invariant: "COUNT_DONE < 2",
    tests: [
      ["TEST_ASK", '\\E m \\in sent: m.type = "ask" /\\ m.at = n'],
      ["TEST_VOTE", '\\E m \\in sent: m.type = "vote" /\\ m.from = p /\\ m.at = n'],
      ["COUNT_DONE", 'Cardinality({m \\in sent: m.type = "done" /\\ m.value = w})'],
    ],
    status: 12,
  },
  {
    name: "values that no record has",
    init: "0",
    next: "step < 4 /\\ step' = step + 1 /\\ \\E p \\in P, n \\in -2..1: mark' = mark + n /\\ ~(TEST_FAR) /\\ Send([from |-> p, at |-> n, isOld |-> n < 0])",
    invariant: "COUNT_LOW + COUNT_HIGH = 0 /\\ COUNT_OLD <= Cardinality(sent)",
    tests: [
      ["TEST_FAR", "\\E m \\in sent: m.at = mark - 9"],
      ["COUNT_LOW", "Cardinality({m \\in sent: m.at = -9 - step})"],
      ["COUNT_HIGH", "Cardinality({m \\in sent: m.from = a /\\ m.at = 1000 * (step + 1)})"],
      ["COUNT_OLD", "Cardinality({m \\in sent: m.isOld = TRUE})"],
    ],
    status: 0,
  },
  {
    name: "values that no table has room for",
    init: "0",
    next: "step < 3 /\\ step' = step + 1 /\\ UNCHANGED mark /\\ \\E p \\in P: Send([from |-> p, at |-> 200 * step - 100])",
    invariant: "COUNT_FIRST <= 1 /\\ COUNT_LAST <= 1",
    tests: [
      ["COUNT_FIRST", "Cardinality({m \\in sent: m.at = -100})"],
      ["COUNT_LAST", "Cardinality({m \\in sent: m.at = 200 * step - 300})"],
    ],
    status: 0,
  },
  {
    name: "a number and a model value with the same place",
    init: "0",
    next: "step < 4 /\\ step' = step + 1 /\\ \\E x \\in P \\cup V \\cup 0..12: mark' = COUNT_SAME /\\ Send([value |-> x])",
    invariant: "mark <= 1 /\\ COUNT_TWELVE <= 1",
    tests: [
      ["COUNT_SAME", "Cardinality({m \\in sent: m.value = x})"],
      ["COUNT_TWELVE", "Cardinality({m \\in sent: m.value = 12})"],
    ],
    status: 0,
  },
  {
    name: "records that no permutation changes",
    init: "0",
    next: "step < 4 /\\ step' = step + 1 /\\ \\E p \\in P, n \\in 0..1: mark' = p /\\ ~(TEST_LAST) /\\ Send([at |-> step - n])",
    invariant: "COUNT_FIRST <= 1",
    tests: [
      ["TEST_LAST", "\\E m \\in sent: m.at = step"],
      ["COUNT_FIRST", "Cardinality({m \\in sent: m.at = 0})"],
    ],
    status: 0,
  },
  {
    name: "a field that only other records have",
    init: "0",
    next: 'step < 3 /\\ step\' = step + 1 /\\ UNCHANGED mark /\\ \\E p \\in P: Send([type |-> "one", from |-> p]) \\/ (Send([type |-> "two", to |-> p]) /\\ ~(TEST_TO))',
    invariant: "COUNT_FROM <= 3",
    tests: [
      ["TEST_TO", '\\E m \\in sent: m.type = "two" /\\ m.to = p'],
      ["COUNT_FROM", 'Cardinality({m \\in sent: m.type = "one" /\\ m.from = a})'],
    ],
    status: 0,
  },
];

const replaceTests = (text: string, tests: [string, string][], isPlain: boolean) =>
  tests.reduce((result, test) => {
    const split = /^(.*: )(.*?)(\}\))?$/.exec(test[1]);
    const plain = split && `${split[1]}((${split[2]}) = TRUE)${split[3] ?? ""}`;
    return result.replaceAll(test[0], () => `(${isPlain ? plain : test[1]})`);
  }, text);

const run = (setting: string, environment: Record<string, string>, workers = "1") => {
  writeFileSync(
    join(DIRECTORY, "M.cfg"),
    `INIT Init\nNEXT Next\nINVARIANT Inv\nCONSTANTS a = a b = b c = c u = u w = w None = None\n${setting.includes("DEADLOCK") ? "" : "CHECK_DEADLOCK FALSE"}\n${setting}\n`,
  );
  const result = spawnSync(
    process.execPath,
    [CLI, "-workers", workers, "-fp", "0", "-seed", "1", "-noTE", "M.tla"],
    { cwd: DIRECTORY, encoding: "utf8", env: { ...process.env, ...environment } },
  );
  return {
    status: result.status,
    counts: /\d+ states generated, \d+ distinct states found, \d+ states left/.exec(
      result.stdout,
    )?.[0],
    collisions: /based on the actual fingerprints: *val = (\S+)/.exec(result.stdout)?.[1],
    depth: /depth of the complete state graph search is (\d+)/.exec(result.stdout)?.[1],
  };
};

const ENGINES: Record<string, string>[] = [
  { TLA_TS_RULES: "0", TLA_TS_SECOND_THREAD: "0" },
  { TLA_TS_RULES: "1", TLA_TS_CLOSURES: "1", TLA_TS_SECOND_THREAD: "0" },
];

afterAll(() => {
  rmSync(DIRECTORY, { recursive: true });
});

describe.each(["", "SYMMETRY Sym"])("sets of records with the setting %j", (setting) => {
  it.each(CASES)("count $name as the records one by one", (given) => {
    const getText = (isPlain: boolean) =>
      getSpec(
        given.init,
        replaceTests(given.next, given.tests, isPlain),
        replaceTests(given.invariant, given.tests, isPlain),
      );
    writeFileSync(join(DIRECTORY, "M.tla"), getText(true));
    const expected = run(setting, ENGINES[0]);
    expect(expected.status).toBe(given.status);
    expect(expected.counts).toBeDefined();
    writeFileSync(join(DIRECTORY, "M.tla"), getText(false));
    for (const engine of ENGINES) expect(run(setting, engine)).toEqual(expected);
    if (given.status === 0) {
      const shared = run(setting, ENGINES[1], "4");
      expect([shared.status, shared.counts]).toEqual([expected.status, expected.counts]);
    }
  });
});

const GROWING = `---- MODULE M ----
EXTENDS Integers, Sequences, FiniteSets, TLC
CONSTANTS a, b, c, u, w, None
VARIABLES sent, queue, held, total
Kinds == {[type |-> "up", by |-> 1], [type |-> "down", by |-> 2], [type |-> "stay"]}
Init == sent = {} /\\ queue = <<>> /\\ held = [type |-> "stay"] /\\ total = 0
Next == /\\ ~(STOP_HERE)
        /\\ \\/ total < 24 /\\ total' = total + 1 /\\ UNCHANGED <<sent, queue, held>>
           \\/ \\E k \\in Kinds: Len(queue) < 3 /\\ queue' = Append(queue, k) /\\ UNCHANGED <<sent, held, total>>
           \\/ queue # <<>> /\\ held' = Head(queue) /\\ queue' = Tail(queue) /\\ UNCHANGED <<sent, total>>
           \\/ \\E n \\in 0..3: Cardinality(sent) < 3 /\\ sent' = sent \\cup {[at |-> n, kind |-> held.type]} /\\ UNCHANGED <<queue, held, total>>
Inv == INVARIANT_HERE
====`;

describe("a search that changes to packed rows", () => {
  const reached = 'total = 20 /\\ held.type = "up" /\\ Cardinality(sent) = 3';
  it.each<[string, string, string, number]>([
    ["every state", "Cardinality({m \\in sent: m.at = 0}) <= 3", "FALSE", 0],
    ["a broken invariant", `~(${reached})`, "FALSE", 12],
    ["a deadlock", "TRUE", reached, 11],
  ])("reports %s as one that doesn't", (_name, invariant, stop, status) => {
    const spec = GROWING.replace("INVARIANT_HERE", () => invariant);
    writeFileSync(
      join(DIRECTORY, "M.tla"),
      spec.replace("STOP_HERE", () => stop),
    );
    const setting = status === 11 ? "CHECK_DEADLOCK TRUE" : "";
    const expected = run(setting, ENGINES[0]);
    expect(expected.status).toBe(status);
    expect(run(setting, ENGINES[1])).toEqual(expected);
    if (status === 0) {
      const shared = run(setting, ENGINES[1], "4");
      expect([shared.status, shared.counts]).toEqual([expected.status, expected.counts]);
    }
  });
});
