import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished } from "vite-plus/test";
import { check, type CheckOptions, formatValue } from "../../src";
import { checkOnTier } from "./check-harness";

const IS_TIER_USED = false;
const IS_TIER_DECLINED = true;

// TLC's default set bound, given explicitly, keeps the search on the interpreter.
const INTERPRETED_SET_SIZE = 1_000_000;

const CLI = join(import.meta.dirname, "../../dist/cli.js");

const CONFIG = "INIT Init\nNEXT Next\nINVARIANT Inv\nCHECK_DEADLOCK FALSE\n";

const getModule = (body: string) =>
  `---- MODULE M ----\nEXTENDS Integers, Sequences, FiniteSets, TLC\n${body}\n====\n`;

const getReport = async (options: CheckOptions) => {
  const result = await check(options);
  return {
    status: result.status,
    message: result.failure?.message,
    counts: [result.generatedStates, result.distinctStates, result.depth],
    trace: (result.failure?.trace ?? result.violation?.trace ?? []).map((entry) =>
      Object.values(entry.state).map((value) => formatValue(value)),
    ),
  };
};

const expectSame = async (body: string, isTierDeclined: boolean, config = CONFIG) => {
  const options = { source: getModule(body), config };
  expect((await checkOnTier(options)).isTierDeclined).toBe(isTierDeclined);
  const report = await getReport(options);
  expect(report).toEqual(await getReport({ ...options, maxSetSize: INTERPRETED_SET_SIZE }));
  return report;
};

const MIXED = `VARIABLES r, q, s
Vals == {"x", "y"} \\cup {"z"}
Init == r = [a |-> 0, b |-> "x"] /\\ q = <<"x", 1>> /\\ s = {}
Next == \\/ \\E v \\in 0..2 : r' = [r EXCEPT !.a = v] /\\ UNCHANGED <<q, s>>
        \\/ \\E v \\in Vals : r' = [r EXCEPT !.a = v] /\\ UNCHANGED <<q, s>>
        \\/ r.b = "x" /\\ q' = <<q[1], r.a>> /\\ UNCHANGED <<r, s>>
        \\/ s' = {[from |-> r.a, to |-> r.b]} /\\ UNCHANGED <<r, q>>
        \\/ s' = {} /\\ r' = [a |-> "x", b |-> "y"] /\\ UNCHANGED q
`;

describe("typed tier", () => {
  it("checks a field that holds integers and strings", async () => {
    const report = await expectSame(`${MIXED}Inv == Cardinality(s) < 2`, IS_TIER_USED);
    expect(report.status).toBe("success");
  });

  it.each([
    ["an equality", "r.a = 1 \\/ TRUE"],
    ["an inequality", 'r.a # "x" \\/ TRUE'],
    ["a record", "r = [a |-> 5, b |-> r.b] \\/ TRUE"],
    ["a tuple", 'q = <<"x", 1>> \\/ TRUE'],
    ["an interval", "r.a \\in 0..5 \\/ TRUE"],
    ["the naturals", "r.a \\in Nat \\/ TRUE"],
    ["a set of integers", "r.a \\in {0, 5} \\/ TRUE"],
    ["a set of strings", 'r.a \\in {"x", "q"} \\/ TRUE'],
    ["a set of records", '[from |-> 7, to |-> "x"] \\in s \\/ TRUE'],
    ["a union", "Cardinality({r.a} \\cup {0}) > 0"],
    ["an order", "r.a < 5 \\/ TRUE"],
  ])("reports TLC's error where %s compares an integer with a string", async (_name, invariant) => {
    const report = await expectSame(`${MIXED}Inv == ${invariant}`, IS_TIER_DECLINED);
    expect(report.status).toBe("error");
    expect(report.message).toMatch(/Attempted to |should be an integer/);
  });

  it.each([
    "3 \\in DOMAIN [a |-> r.b]",
    '1 \\in Int \\cup {"none"}',
    '<<{1} \\X {1, 2}>> # <<{"x"} \\X {1}>>',
    '{r.a} = {"x", "y"}',
    '{r.a} \\in {{"x"}, {"y", "z"}}',
    '\\E w \\in {{"x", "y"}} : {r.a} \\subseteq w',
    "\\E w \\in [a : {1}] : r.a \\in DOMAIN w",
  ])("leaves %s to the interpreter, as TLC's sets decide what it compares", async (invariant) => {
    await expectSame(`${MIXED}Inv == (${invariant}) \\/ TRUE`, IS_TIER_DECLINED);
  });

  it.each([
    ["an invariant", 76, "Inv == n < 5 \\/ r.a # 7", "", "INVARIANT Inv"],
    ["a guard", 75, "", "\\/ (n = 5 /\\ r.a = 1 /\\ UNCHANGED <<r, n, s>>)", ""],
    ["an order", 255, "", "\\/ (n = 5 /\\ r.a < 3 /\\ UNCHANGED <<r, n, s>>)", ""],
    ["a set", 76, "Inv == n < 5 \\/ r.a \\in {0, 1, 2, 3} \\/ TRUE", "", "INVARIANT Inv"],
    ["an interval", 76, "Inv == n < 5 \\/ r.a \\in 0..3 \\/ TRUE", "", "INVARIANT Inv"],
    ["a constraint", 75, "Small == n < 5 \\/ r.a # 2", "", "CONSTRAINT Small"],
    ["a step", 75, "Move == [][r'.a # r.a \\/ n < 9]_<<r, n, s>>", "", "PROPERTY Move"],
    ["a new set", 75, "", '\\/ (n = 5 /\\ s\' = {r.a, "w"} /\\ UNCHANGED <<r, n>>)', ""],
    ["a domain", 76, "Inv == n < 5 \\/ [k \\in 0..2 |-> k][r.a] < 3", "", "INVARIANT Inv"],
    ["a sum", 76, "Inv == n < 5 \\/ r.a + 1 > 0", "", "INVARIANT Inv"],
    ["a temporal property", 255, "Ends == <>[](r.a = 2)", "", "PROPERTY Ends"],
  ])(
    "gives the same error, trace and exit code with four workers where %s compares the kinds",
    (_name, exitCode, definition, step, option) => {
      const directory = mkdtempSync(join(tmpdir(), "tla-kinds-"));
      onTestFinished(() => rmSync(directory, { recursive: true }));
      const body = `VARIABLES r, n, s
Init == r = [a |-> 0, b |-> "x"] /\\ n = 0 /\\ s = {}
Next == \\/ n < 6 /\\ n' = n + 1 /\\ r' = [r EXCEPT !.a = n % 3] /\\ s' = s
        \\/ n = 4 /\\ r' = [r EXCEPT !.a = "y"] /\\ n' = 5 /\\ s' = {r.b}
        \\/ n > 0 /\\ r.b = "x" /\\ r' = [r EXCEPT !.b = "z"] /\\ UNCHANGED <<n, s>>
        \\/ n > 2 /\\ s' = {r.b, "w"} /\\ UNCHANGED <<r, n>>
        ${step}
${definition}`;
      writeFileSync(join(directory, "M.tla"), getModule(body));
      writeFileSync(
        join(directory, "M.cfg"),
        `INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE\n${option}\n`,
      );
      const reports = ["1", "4"].flatMap((workers) =>
        ["0", "1"].map((rules) => {
          const result = spawnSync(
            process.execPath,
            [CLI, "-workers", workers, "-fp", "0", "-seed", "1", "-noTE", "M.tla"],
            {
              cwd: directory,
              encoding: "utf8",
              timeout: 60_000,
              env: { ...process.env, TLA_TS_RULES: rules },
            },
          );
          const lines = result.stdout.split("\n");
          const start = lines.findIndex((line) => line.startsWith("Error:"));
          return {
            status: result.status,
            text: lines
              .slice(start)
              .filter((line) => !/^(?:Finished|Progress)|\d+ states generated|depth/.test(line))
              .join("\n"),
          };
        }),
      );
      expect(reports[0].status).toBe(exitCode);
      expect(reports[0].text).toMatch(/Attempted to |should be an integer|should be a/);
      expect(reports[0].text).toContain("State 5:");
      for (const report of reports) expect(report).toEqual(reports[0]);
    },
  );

  it.each([
    [
      "a range that ends before the outer variable",
      "\\E i \\in 1..3 : (\\E p \\in 0..(i - 1) : [type |-> 1, acc |-> p, bal |-> i] \\in msgs) /\\ chosen' = chosen \\cup {i} /\\ UNCHANGED msgs",
      "TRUE",
    ],
    [
      "the quorums that hold the outer variable",
      "\\E i \\in 1..3 : (\\E Q \\in {Q \\in Quorums \\cup {{1}} : i \\in Q} : \\A a \\in Q : [type |-> 1, acc |-> a, bal |-> i] \\in msgs) /\\ chosen' = chosen \\cup {i} /\\ UNCHANGED msgs",
      "TRUE",
    ],
    [
      "the quorums that hold the outer variable, by an operator",
      "\\E i \\in 1..3 : (\\E Q \\in With(i) : \\A a \\in Q : [type |-> 1, acc |-> a, bal |-> i] \\in msgs) /\\ chosen' = chosen \\cup {i} /\\ UNCHANGED msgs",
      "TRUE",
    ],
    [
      "quorums that a function gives for the outer variable",
      "FALSE",
      "\\A i \\in 1..2 : ~\\E Q \\in Of[i] : \\A a \\in Q : [type |-> 1, acc |-> a, bal |-> i] \\in msgs",
    ],
  ])("finds the records of %s", async (_name, step, invariant) => {
    await expectSame(
      `VARIABLES msgs, chosen
Quorums == {{1, 2}, {2, 3}, {1, 3}}
With(i) == {Q \\in Quorums \\cup {{1}} : i \\in Q}
Of == [i \\in 1..2 |-> IF i = 1 THEN {{3, 1}} ELSE {{1, 2}, {2, 3}}]
Init == msgs = {} /\\ chosen = {}
Next == \\/ \\E a \\in 0..3, i \\in 1..3 : Cardinality(msgs) < 3 /\\ msgs' = msgs \\cup {[type |-> 1, acc |-> a, bal |-> i]} /\\ UNCHANGED chosen
        \\/ ${step}
Inv == ${invariant}`,
      IS_TIER_USED,
    );
  });

  it.each([
    ["holds", 3, 0],
    ["breaks", 1, 12],
  ])(
    "finds that a short invariant %s where few steps change what it reads",
    (_name, limit, exitCode) => {
      const directory = mkdtempSync(join(tmpdir(), "tla-kinds-"));
      onTestFinished(() => rmSync(directory, { recursive: true }));
      const body = `VARIABLES left, right, seen
Init == left = 0 /\\ right = 0 /\\ seen = {}
Next == \\/ left < 40 /\\ left' = left + 1 /\\ UNCHANGED <<right, seen>>
        \\/ right < 40 /\\ right' = right + 1 /\\ UNCHANGED <<left, seen>>
        \\/ left = 30 /\\ right % 7 = 3 /\\ Cardinality(seen) < 2 /\\ seen' = seen \\cup {<<left, right>>} /\\ UNCHANGED <<left, right>>
Inv == Cardinality(seen) <= ${limit}`;
      writeFileSync(join(directory, "M.tla"), getModule(body));
      writeFileSync(join(directory, "M.cfg"), CONFIG);
      const reports = ["0", "1"].flatMap((rules) =>
        ["1", "4"].map((workers) => {
          const result = spawnSync(
            process.execPath,
            [CLI, "-workers", workers, "-fp", "0", "-seed", "1", "-noTE", "M.tla"],
            {
              cwd: directory,
              encoding: "utf8",
              timeout: 60_000,
              env: { ...process.env, TLA_TS_RULES: rules },
            },
          );
          const lines = result.stdout.split("\n");
          return {
            status: result.status,
            text: lines.filter((line) =>
              exitCode === 0 ? /states generated, /.test(line) : /^(?:Error|State|\/\\)/.test(line),
            ),
          };
        }),
      );
      expect(reports[0].status).toBe(exitCode);
      expect(reports[0].text.length).toBeGreaterThan(0);
      for (const report of reports) expect(report).toEqual(reports[0]);
    },
  );

  it("counts the ways that a recursive guard holds", async () => {
    const report = await expectSame(
      `VARIABLES x, s
RECURSIVE Some(_, _)
Some(S, n) == n = 0 \\/ (\\E u \\in S : u > n /\\ Some(S \\ {u}, n - 1)) \\/ (\\E u \\in S : u = n)
RECURSIVE Even(_)
RECURSIVE Odd(_)
Even(n) == IF n = 0 THEN 1 ELSE Odd(n - 1) + n
Odd(n) == IF n = 0 THEN 0 ELSE Even(n - 1) + 1
Init == x = 0 /\\ s \\in {{1, 2}, {1, 2, 3}}
Next == \\/ Some(s, x % 3) /\\ x' = (x + Odd(x)) % 7 /\\ UNCHANGED s
        \\/ x' = Even(x) % 7 /\\ s' = {1, 2, 3}
Inv == \\A n \\in s : Even(n) < 90`,
      IS_TIER_USED,
    );
    expect(report.counts[0]).toBeGreaterThan(20);
  });

  it("evaluates a function that refers to itself where a state applies it", async () => {
    await expectSame(
      `VARIABLES x, y
Sum[n \\in 0..9] == IF n = 0 THEN 0 ELSE LET rest == Sum[n - 1] IN (n + rest) % 11
Low[n \\in 0..9] == IF n < x THEN n ELSE Low[n - 1] + 1
Init == x \\in 1..3 /\\ y = 0
Next == y' = (Sum[y % 10] + Low[(y + x) % 10]) % 10 /\\ x' = (x % 4) + 1
Inv == Sum[y] >= 0`,
      IS_TIER_USED,
    );
  });

  it("leaves a branching guard by a function that refers to itself to the interpreter", async () => {
    await expectSame(
      `VARIABLE x
Some[n \\in 0..4] == n = 0 \\/ n = 2 \\/ (n > 0 /\\ Some[n - 1]) \\/ n > 1
Init == x = 0
Next == Some[x] /\\ x' = (x + 1) % 5
Inv == TRUE`,
      IS_TIER_DECLINED,
    );
  });

  it("reports TLC's error where a function that refers to itself gets a value outside its domain", async () => {
    const report = await expectSame(
      `VARIABLE x
Sum[n \\in 0..9] == IF n = 0 THEN 0 ELSE n + Sum[n - 2]
Init == x = 0
Next == x' = x + Sum[x + 2]
Inv == TRUE`,
      IS_TIER_DECLINED,
    );
    expect(report.status).toBe("error");
  });

  it.each([
    ["a record", "[a |-> f, b |-> n > 1]", ""],
    ["a value of a condition", "<<f, IF n > 1 THEN 1 ELSE 0>>", ""],
    ["a record of a symmetric state", "[a |-> f, b |-> n > 1]", "SYMMETRY Perms\n"],
    ["a set of a symmetric state", "{p \\in P : f[p] = 1}", "SYMMETRY Perms\n"],
  ])("tells states apart by a view that is %s", async (_name, view, symmetry) => {
    await expectSame(
      `CONSTANT P
VARIABLES f, n
Perms == Permutations(P)
Seen == ${view}
Init == f = [p \\in P |-> 0] /\\ n = 0
Next == \\E p \\in P : f' = [f EXCEPT ![p] = (@ + 1) % 3] /\\ n' = (n + 1) % 4
Inv == n < 4`,
      IS_TIER_USED,
      `${CONFIG}VIEW Seen\n${symmetry}CONSTANT P = {p1, p2, p3}\n`,
    );
  });

  it.each(["SYMMETRY Perms\n", ""])(
    "reports a violated temporal property without a second search with the config %j",
    async (symmetry) => {
      const report = await expectSame(
        `CONSTANTS P, None
VARIABLES own, bag
Perms == Permutations(P)
Init == own = None /\\ bag = {}
Next == \\E p, q \\in P : \\/ own = None /\\ own' = p /\\ UNCHANGED bag
                        \\/ own = p /\\ bag' = bag \\cup {q} /\\ own' = q
                        \\/ own = p /\\ p \\in bag /\\ own' = None /\\ bag' = bag \\ {p}
Spec == Init /\\ [][Next]_<<own, bag>> /\\ WF_<<own, bag>>(Next)
Inv == TRUE
Full == []<>(bag = {})`,
        IS_TIER_USED,
        `SPECIFICATION Spec\nINVARIANT Inv\nPROPERTY Full\nCHECK_DEADLOCK FALSE\n${symmetry}CONSTANTS P = {p1, p2, p3} None = None\n`,
      );
      expect(report.status).toBe("liveness-violation");
      expect(report.trace.length).toBeGreaterThan(1);
    },
  );

  it("changes a place of a tuple that holds a model value and integers", async () => {
    await expectSame(
      `CONSTANTS P, None
VARIABLE t
Init == t = [p \\in P |-> <<0, None>>]
Next == \\E p, o \\in P : \\/ t[p][2] = None /\\ t' = [t EXCEPT ![p][2] = o]
                        \\/ t[p][2] = o /\\ t' = [t EXCEPT ![p] = <<1, 0>>]
                        \\/ t[p][1] = 1 /\\ t' = [t EXCEPT ![p][2] = None, ![o][1] = 2]
Inv == \\A p \\in P : t[p][1] < 3`,
      IS_TIER_USED,
      `${CONFIG}CONSTANTS P = {p1, p2, p3} None = None\n`,
    );
  });
});
