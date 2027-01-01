import { readFileSync } from "node:fs";
import { Session } from "node:inspector/promises";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { check, formatValue, TlaError, type CheckProgress, type CheckResult } from "../../src";
import { printCheckProgress, printResult, type Timing } from "../../src/cli/tlc-output";
import {
  getErrorExitCode,
  getUnexpectedException,
  STACK_OVERFLOW_MESSAGE,
  UNEXPECTED_EVAL_EXCEPTION,
} from "../../src/errors";
import { checkWithClock } from "../../src/parallel";
import type { MessagePrinter } from "../../src/tlc/messages";
import type { TlcVersion } from "../../src/tlc/version";
import { checkFixture, formatCallStackLines } from "./check-harness";

const DIRECTORY = join(import.meta.dirname, "../fixtures/liveness");

const SOURCE = readFileSync(join(DIRECTORY, "Liveness.tla"), "utf8");

const CHAIN =
  '---- MODULE Chain ----\nEXTENDS Naturals, TLC\nVARIABLE x\nInit == x = 0\nNext == x < 40 /\\ PrintT(x) /\\ x\' = x + 1\nSpec == Init /\\ [][Next]_x\nLive == <>(x >= 0)\nFalse == FALSE\nNumber == 42\nDivided == 1 \\div 0\nState == x > 0\nPrinted == PrintT(<<"periodic", TLCGet("distinct")>>)\nTruth == TRUE\nLeveled == TLCGet("level") = 1\n====';

const VIEW_MERGE =
  "---- MODULE ViewMerge ----\nVARIABLES p, q\nvars == <<p, q>>\nInit == p = 0 /\\ q = 0\nReq == p = 0 /\\ p' = 1 /\\ UNCHANGED q\nGo == p = 1 /\\ p' = 0 /\\ q' = 1\nFair == Init /\\ [][Req \\/ Go]_vars /\\ WF_vars(Go)\nUnfair == Init /\\ [][Req \\/ Go]_vars\nServed == (p = 1) ~> (q = 1)\nSettles == <>[](p = 0) \\/ Served\nView == q\n====";

const SYMMETRY_MERGE =
  "---- MODULE SymmetryMerge ----\nEXTENDS TLC\nCONSTANTS Procs\nVARIABLES p, q\nvars == <<p, q>>\nFirst == CHOOSE proc \\in Procs : TRUE\nInit == p = First /\\ q = 0\nReq == p' \\in Procs \\ {p} /\\ UNCHANGED q\nGo == p # First /\\ p' = First /\\ q' = 1\nSkip == q = 0 /\\ q' = 1 /\\ UNCHANGED p\nFair == Init /\\ [][Req \\/ Go \\/ Skip]_vars /\\ SF_vars(Go)\nUnfair == Init /\\ [][Req \\/ Go \\/ Skip]_vars\nServed == (p # First) ~> (q = 1)\nSettles == <>[](p = First) \\/ Served\nPerms == Permutations(Procs)\n====";

const SYMMETRY_CONFIG = "CONSTANTS Procs = {a, b}\nSYMMETRY Perms";

const getPrintedResult = (result: CheckResult, progress: CheckProgress[] = []) => {
  const printed: string[] = [];
  const printer: MessagePrinter = {
    isTool: false,
    isDiffTrace: false,
    version: "master",
    print: (_code, _level, text) => printed.push(text),
    printOutput: () => {},
  };
  const timing: Timing = {
    startTime: Date.now(),
    isParsed: true,
    livenessStartTime: undefined,
    lastProgress: undefined,
  };
  for (const item of progress) printCheckProgress(printer, item, timing, ".");
  printResult(result, printer, timing);
  return printed;
};

const checkGithub710 = (configName: string, version?: TlcVersion) =>
  checkFixture("github710", "Github710d", configName, { version });

const TLC_VERDICTS: [string, string][] = [
  ["Unfair-ReachesLimit", "liveness-violation"],
  ["Unfair-StaysAtLimit", "liveness-violation"],
  ["Unfair-Served", "liveness-violation"],
  ["Unfair-TokenMoves", "liveness-violation"],
  ["Unfair-NeverCritical", "liveness-violation"],
  ["Fair-ReachesLimit", "success"],
  ["Fair-StaysAtLimit", "success"],
  ["Fair-Served", "success"],
  ["Fair-TokenMoves", "success"],
  ["Fair-NeverCritical", "liveness-violation"],
  ["Strong-ReachesLimit", "success"],
  ["Strong-StaysAtLimit", "success"],
  ["Strong-Served", "success"],
  ["Strong-TokenMoves", "success"],
  ["Strong-NeverCritical", "liveness-violation"],
];

describe("liveness matches TLC", () => {
  it.each(TLC_VERDICTS)("%s is %s", async (name, status) => {
    const result = await check({
      source: SOURCE,
      config: readFileSync(join(DIRECTORY, `${name}.cfg`), "utf8"),
    });
    expect(result.status).toBe(status);
    expect([result.generatedStates, result.distinctStates]).toEqual([92, 36]);
  });

  it("finds the liveness violation in SccResizeLiveness with the seed and polynomial of TLC's Github1523Test", async () => {
    const result = await checkFixture("github1523", "SccResizeLiveness", "SccResizeLiveness", {
      seed: 1n,
      fingerprintPolynomial: 7,
    });
    expect([result.status, result.generatedStates, result.distinctStates]).toEqual([
      "liveness-violation",
      97,
      96,
    ]);
  });

  it("finds a violation that starts with a step its strong fairness and property rule out of the cycle, as TLC does", async () => {
    const result = await check({
      source: `---- MODULE Reach ----
EXTENDS Naturals
VARIABLE x
Go == x < 2 /\\ x' = x + 1
Spin == x = 2 /\\ x' = 3
Back == x = 3 /\\ x' = 2
Next == Go \\/ Spin \\/ Back
Spec == x = 0 /\\ [][Next]_x /\\ SF_x(Go)
Live == []<>(x = 0)
====`,
      config: "SPECIFICATION Spec\nPROPERTY Live",
    });
    expect([
      result.violation?.name,
      result.violation?.trace.map((step) => step.state.x),
      result.violation?.loopStart,
    ]).toEqual(["Live", [0, 1, 2], 2]);
  });

  it("finds a violation that starts from the second of two initial states, as TLC does", async () => {
    const result = await check({
      source: `---- MODULE Two ----
EXTENDS Naturals
VARIABLE x
Init == x \\in {0, 1}
Step == x < 2 /\\ x' = x + 1
Next == Step \\/ (x = 2 /\\ UNCHANGED x)
Spec == Init /\\ [][Next]_x /\\ WF_x(Step)
Settle == (<>[](x = 0) \\/ <>[](x = 1)) /\\ (<>[](x = 0) \\/ <>[](x = 2))
====`,
      config: "SPECIFICATION Spec\nPROPERTY Settle",
    });
    expect([
      result.violation?.name,
      result.violation?.trace.map((step) => step.state.x),
      result.violation?.loopStart,
    ]).toEqual(["Settle", [1, 2], 1]);
  });

  it("reports the same one of several violating cycles as TLC under two strongly fair actions", async () => {
    const result = await check({
      source: `---- MODULE Order ----
EXTENDS Naturals
VARIABLE x
Start == x = 0 /\\ x' \\in {1, 4}
A == x = 1 /\\ x' = 2
B == (x = 2 /\\ x' = 1) \\/ (x = 4 /\\ x' = 5)
Back == x = 5 /\\ x' = 4
Next == Start \\/ A \\/ B \\/ Back
Spec == x = 0 /\\ [][Next]_x /\\ SF_x(A) /\\ SF_x(B) /\\ WF_x(Next)
Live == []<>(x = 0)
Settles == <>[](x # 1)
====`,
      config: "SPECIFICATION Spec\nPROPERTIES Settles Live",
    });
    expect([
      result.violation?.name,
      result.violation?.trace.map((step) => step.state.x),
      result.violation?.loopStart,
    ]).toEqual(["Live", [0, 4, 5], 1]);
  });

  it("finds a cycle of four states whose fair actions are on opposite sides, as TLC does", async () => {
    const result = await check({
      source: `---- MODULE Round ----
EXTENDS Naturals
VARIABLE x
A == x = 1 /\\ x' = 2
B == x = 3 /\\ x' = 4
Next == A \\/ B \\/ (x \\in {2, 4} /\\ x' = (x % 4) + 1)
Spec == x = 1 /\\ [][Next]_x /\\ SF_x(A) /\\ SF_x(B) /\\ WF_x(Next)
Live == []<>(x = 0)
====`,
      config: "SPECIFICATION Spec\nPROPERTY Live",
    });
    expect([
      result.violation?.name,
      result.violation?.trace.map((step) => step.state.x),
      result.violation?.loopStart,
    ]).toEqual(["Live", [1, 2, 3, 4], 0]);
  });

  it("searches the behavior graph a bounded number of times under eight strongly fair actions", async () => {
    const session = new Session();
    session.connect();
    await session.post("Profiler.enable");
    await session.post("Profiler.startPreciseCoverage", { callCount: true, detailed: false });
    const result = await check({
      source: `---- MODULE Ring ----
EXTENDS Naturals
VARIABLES token, tick
vars == <<token, tick>>
Pass(node) == token = node /\\ token' = (node % 8) + 1 /\\ UNCHANGED tick
Tick == tick' = 1 - tick /\\ UNCHANGED token
Next == Tick \\/ \\E node \\in 1..8 : Pass(node)
Spec == token = 1 /\\ tick = 0 /\\ [][Next]_vars /\\ \\A node \\in 1..8 : SF_vars(Pass(node))
Live == []<>(token = 1)
====`,
      config: "SPECIFICATION Spec\nPROPERTY Live",
      livenessCheck: "final",
    });
    const coverage = await session.post("Profiler.takePreciseCoverage");
    session.disconnect();
    const calls = coverage.result
      .filter((script) => script.url.endsWith("/src/liveness-checker.ts"))
      .flatMap((script) => script.functions)
      .reduce((count, block) => count + block.ranges[0].count, 0);
    expect([result.status, result.distinctStates]).toEqual(["success", 16]);
    expect(calls).toBeGreaterThan(0);
    expect(calls).toBeLessThan(20000);
  });

  it("evaluates a fairness check that prints on each step, as TLC does", async () => {
    const printed: string[] = [];
    await check({
      source: readFileSync(join(DIRECTORY, "PrintedFairness.tla"), "utf8"),
      config: readFileSync(join(DIRECTORY, "PrintedFairness.cfg"), "utf8"),
      onPrint: (text) => printed.push(String(text)),
    });
    expect(printed).toEqual(Array(9).fill('"a"'));
  });

  it.each([
    [
      "an action",
      "\\A c \\in {5, 6} : WF_x(PrintT(c) /\\ Next)",
      "<>(x = 1)",
      [5, 5, 6, 6, 5, 6, 5, 5, 6, 6, 5, 6],
    ],
    [
      "a state predicate",
      "WF_x(Next)",
      "\\A c \\in {5, 6} : (x = 0 /\\ PrintT(c)) ~> (x = 1)",
      [5, 6, 5, 6, 5, 6, 5, 6],
    ],
    [
      "a function that a variable holds",
      "WF_x(Next)",
      "\\A f \\in {[n \\in Nat |-> PrintT(n)]} : <>(x = 1 /\\ f[x]) /\\ []<>(f[x])",
      [1, 0, 0, 1, 1, 1],
    ],
  ])(
    "prints from %s under a quantifier each time a liveness check evaluates it, as TLC does",
    async (_name, fairness, property, expected) => {
      for (const coverage of [undefined, 1]) {
        const printed: number[] = [];
        await check({
          source: `---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLE x\nInit == x = 0\nNext == x' = (x + 1) % 2\nSpec == Init /\\ [][Next]_x /\\ ${fairness}\nProp == ${property}\n====`,
          config: "SPECIFICATION Spec\nPROPERTY Prop",
          coverage,
          onPrint: (text) => printed.push(Number(text)),
        });
        expect(printed).toEqual(expected);
      }
    },
  );

  it("evaluates ENABLED once for each action and state under -coverage where it charges no value", async () => {
    const session = new Session();
    session.connect();
    await session.post("Profiler.enable");
    await session.post("Profiler.startPreciseCoverage", { callCount: true, detailed: false });
    const result = await check({
      source: `---- MODULE Ring ----
EXTENDS Naturals, TLC
VARIABLES token, tick
vars == <<token, tick>>
Shown == PrintT(token)
Pass(node) == token = node /\\ token' = (node % 4) + 1 /\\ UNCHANGED tick
Tick == tick' = 1 - tick /\\ UNCHANGED token
Next == Tick \\/ \\E node \\in 1..4 : Pass(node)
Spec == token = 1 /\\ tick = 0 /\\ [][Next]_vars /\\ \\A node \\in 1..4 : SF_vars(Pass(node))
Live == []<>(token = 1)
====`,
      config: "SPECIFICATION Spec\nPROPERTY Live",
      livenessCheck: "final",
      coverage: 1,
    });
    const coverage = await session.post("Profiler.takePreciseCoverage");
    session.disconnect();
    const calls = coverage.result
      .filter((script) => script.url.endsWith("/src/tlc/replay.ts"))
      .flatMap((script) => script.functions)
      .filter((block) => block.functionName === "replayEnabled")
      .reduce((count, block) => count + block.ranges[0].count, 0);
    expect([result.status, result.distinctStates, calls]).toEqual(["success", 8, 32]);
  });

  it("checks the steps of each action before it generates the next action's steps for a state it reaches again in the tableau, as TLC does", async () => {
    const printed: string[] = [];
    await check({
      source:
        '---- MODULE M ----\nEXTENDS TLC\nVARIABLE x\nA0 == PrintT(<<"A0", x>>) /\\ x\' = ~x\nA1 == PrintT(<<"A1", x>>) /\\ UNCHANGED x\nSpec == x = FALSE /\\ [][A0 \\/ A1]_x /\\ WF_<<x>>(A0) /\\ WF_x(A1)\nProp == x ~> ~x\n====',
      config: "SPECIFICATION Spec\nPROPERTY Prop",
      onPrint: (text) => printed.push(String(text).replace(/<<"(A\d)", (\w)\w*>>/, "$1$2")),
    });
    expect(printed.join(" ")).toBe(
      "A0F A1F A0F A1F A0F A0F A1F A0T A1T A0T A0T A1T A0T A1T A0T A1T A0T A0T A0T A1T A1T A0T A1T",
    );
  });

  it("finds a lasso in the part of the graph that TLC's periodic check sees", async () => {
    let now = 0;
    const result = await checkWithClock(
      {
        source:
          "---- MODULE Tree ----\nEXTENDS Naturals\nVARIABLE x\nNext == x < 4000000 /\\ x' \\in {2 * x + 1, 2 * x + 2}\nSpec == x = 0 /\\ [][Next]_x\nProperty == TRUE ~> FALSE\n====",
        config: "SPECIFICATION Spec\nPROPERTY Property",
      },
      { now: () => (now += 1) },
    );
    expect(result.status).toBe("liveness-violation");
  });

  it.each([
    [0, 500, [3000, 63_500, 124_000, 184_500, 245_000]],
    [0, 750, [3000]],
    [0, 2000, [3000, 125_000, 187_000, 249_000]],
    [0, 20_000, [3000, 203_000, 283_000]],
    [10_000, 2000, [13_000, 75_000, 137_000, 199_000, 261_000]],
  ])(
    "checks the partial graph each minute only while the runtime ratio TLC last recorded is below 0.2, when the initial states take %i ms and a check takes %i ms",
    async (initialDuration, checkDuration, expected) => {
      let now = 0;
      const checkedAt: number[] = [];
      const result = await checkWithClock(
        {
          source:
            "---- MODULE Ticks ----\nEXTENDS Naturals, TLC\nVARIABLE x\nNext == x < 2500 /\\ PrintT(x) /\\ x' = x + 1\nSpec == x = 0 /\\ [][Next]_x\nProp == <>(x >= 0)\n====",
          config: "SPECIFICATION Spec\nPROPERTY Prop\nCHECK_DEADLOCK FALSE",
          onPrint: () => {
            now += 100;
          },
          onProgress: (progress) => {
            if (progress.kind === "initial-states-computed") now += initialDuration;
            if (progress.kind !== "liveness-started" || progress.isComplete) return;
            checkedAt.push(now);
            now += checkDuration;
          },
        },
        { now: () => now },
      );
      expect([result.status, checkedAt]).toEqual(["success", expected]);
    },
  );

  it.each([
    ["", [3000, 123_750, 244_500]],
    ["\n_PERIODIC Truth", [3000]],
  ])(
    "keeps a runtime ratio of exactly 0.2 while the graph hasn't grown only when a _PERIODIC is set, as TLC skips its early return, with config %j",
    async (periodic, expected) => {
      let now = 0;
      let stateDuration = 100;
      const checkedAt: number[] = [];
      const result = await checkWithClock(
        {
          source: CHAIN,
          config: `SPECIFICATION Spec\nPROPERTY Live\nCHECK_DEADLOCK FALSE${periodic}`,
          onPrint: () => {
            now += stateDuration;
          },
          onProgress: (progress) => {
            if (progress.kind !== "liveness-started" || progress.isComplete) return;
            checkedAt.push(now);
            now += 750;
            stateDuration = 30_000;
          },
        },
        { now: () => now },
      );
      expect([result.status, checkedAt]).toEqual(["success", expected]);
    },
  );

  it("reports a lasso whose cycle returns to an earlier state", async () => {
    const result = await check({
      source: SOURCE,
      config: readFileSync(join(DIRECTORY, "Unfair-ReachesLimit.cfg"), "utf8"),
    });
    const violation = result.violation;
    expect(violation?.loopStart).toBeDefined();
    expect(violation?.loopStart).toBeLessThan(violation?.trace.length ?? 0);
  });

  it("reports a cycle that steps back to its first state between tableau nodes as a loop, where TLC prints stuttering", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\nNext == (x < 2 /\\ x' = x + 1) \\/ (x = 2 /\\ x' = 0)\nSpec == x = 0 /\\ [][Next]_x /\\ WF_x(Next)\nProp == ~((x = 1) ~> (x = 0))\n====",
      config: "SPECIFICATION Spec\nPROPERTY Prop",
    });
    expect([
      result.violation?.trace.map((step) => [step.label, step.state.x]),
      result.violation?.loopStart,
    ]).toEqual([
      [
        [undefined, 0],
        ["Next line 4, col 10 to line 4, col 28 of module M", 1],
        ["Next line 4, col 10 to line 4, col 28 of module M", 2],
        ["Next line 4, col 35 to line 4, col 49 of module M", 0],
      ],
      0,
    ]);
  });

  it('orders the successors a liveness step adds by the VIEW at their own TLCGet("level"), as TLC\'s SetOfStates does', async () => {
    const result = await check({
      source:
        '---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLE x\nInit == x = 0\nNext == x\' \\in {(x + 1) % 7, (x * 2) % 7, (x + 3) % 7}\nSpec == Init /\\ [][Next]_x /\\ WF_x(Next)\nView == IF TLCGet("level") = 0 THEN x * 13 ELSE x\nLive == <>(x = 9)\n====',
      config: "SPECIFICATION Spec\nVIEW View\nPROPERTY Live",
    });
    expect([
      result.violation?.trace.map((step) => step.state.x),
      result.violation?.loopStart,
    ]).toEqual([[0, 1, 4], 0]);
  });

  it.each([
    ["a tableau", "x < 2 /\\ x' = x + 1", "<>(x = 9)", "0 1 0 1 0 2 1 1 2 2 2"],
    ["no tableau", "x < 2 /\\ x' = x + 1", "[]<><<x' > x>>_x", "0 1 0 1 0 2 1 1 2 2 2"],
    [
      "more successors than its SetOfStates holds at first",
      "x = 0 /\\ x' \\in 1..9",
      "[]<><<x' > x>>_x",
      "0 1 2 3 4 5 6 7 8 9 6 1 8 5 2 7 4 3 0 5 3 9 0 4 7 6 1 8 2 1 1 2 2 3 3 4 4 5 5 6 6 7 7 8 8 9 9",
    ],
  ])(
    "evaluates the VIEW each time TLC's LiveCheck fingerprints a state, for a property with %s",
    async (_title, next, property, expected) => {
      const prints: string[] = [];
      await check({
        source: `---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLE x\nInit == x = 0\nNext == ${next}\nSpec == Init /\\ [][Next]_x\nView == <<x, PrintT(x)>>\nProp == ${property}\n====`,
        config: "SPECIFICATION Spec\nVIEW View\nPROPERTY Prop\nCHECK_DEADLOCK FALSE",
        onPrint: (text) => prints.push(text),
        onProgress: (progress) => {
          if (progress.kind === "liveness-started") prints.push("checks");
        },
      });
      expect(prints.slice(0, prints.indexOf("checks")).join(" ")).toBe(expected);
    },
  );

  it.each([
    [
      "a constraint",
      "CONSTRAINT Reach\nPROPERTY Later",
      "constraint 0, constraint 1, constraint 2, property 2, constraint 2, constraint 3, property 2, property 3, constraint 2, property 2, constraint 3, property 3, constraint 2, property 2, constraint 3, property 3, constraint 3, constraint 4, property 3, property 4, property 2, property 3, property 4",
    ],
    [
      "an action constraint",
      "ACTION_CONSTRAINT Step\nPROPERTY Later",
      "step 0 1, step 0 2, property 2, step 1 2, step 1 3, property 2, property 3, step 1 2, property 2, step 1 3, property 3, step 1 2, property 2, step 1 3, property 3, step 2 3, step 2 4, property 3, property 4, property 2, property 3, property 4",
    ],
  ])(
    "finishes each successor it generates again for a tableau node before the next, with %s that prints",
    async (_title, config, expected) => {
      const prints: string[] = [];
      await check({
        source:
          '---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLE x\nInit == x = 0\nNext == x < 3 /\\ x\' \\in x + 1..x + 2\nSpec == Init /\\ [][Next]_x\nReach == PrintT(<<"constraint", x>>)\nStep == PrintT(<<"step", x, x\'>>)\nLater == [](x = 1 => <>[](x > 1 /\\ PrintT(<<"property", x>>)))\n====',
        config: `SPECIFICATION Spec\nCHECK_DEADLOCK FALSE\n${config}`,
        onPrint: (text) => prints.push(text.replaceAll(/[<>",]/g, "")),
        onProgress: (progress) => {
          if (progress.kind === "liveness-started") prints.push("checks");
        },
      });
      expect(prints.slice(0, prints.indexOf("checks")).join(", ")).toBe(expected);
    },
  );

  it("follows a step from a state a VIEW merges to a state the search stores later, as TLC does", async () => {
    const result = await check({
      source: [
        "---- MODULE ViewLate ----",
        "EXTENDS Naturals",
        "VARIABLES x, y",
        "vars == <<x, y>>",
        "Init == x = 0 /\\ y = 0",
        "Next ==",
        "  \\/ x = 0 /\\ x' = 1 /\\ y' = 0",
        "  \\/ x = 0 /\\ x' = 2 /\\ y' = 1",
        "  \\/ x = 0 /\\ x' = 4 /\\ y' = 0",
        "  \\/ x = 2 /\\ x' = 1 /\\ y' = y",
        "  \\/ x = 1 /\\ y = 0 /\\ x' = 5 /\\ y' = y",
        "  \\/ x = 1 /\\ y = 1 /\\ x' = 3 /\\ y' = y",
        "  \\/ x = 4 /\\ x' = 3 /\\ y' = y",
        "Spec == Init /\\ [][Next]_vars /\\ WF_vars(Next)",
        "Prop == (x = 2) ~> (x = 5)",
        "View == x",
        "====",
      ].join("\n"),
      config: "SPECIFICATION Spec\nPROPERTY Prop\nVIEW View\nCHECK_DEADLOCK FALSE",
    });
    expect(result.status).toBe("liveness-violation");
    expect(result.violation?.trace.map((step) => [step.label, step.state])).toEqual([
      [undefined, { x: 0, y: 0 }],
      ["Next line 8, col 6 to line 8, col 30 of module ViewLate", { x: 2, y: 1 }],
      ["Next line 10, col 6 to line 10, col 30 of module ViewLate", { x: 1, y: 1 }],
      ["Next line 12, col 6 to line 12, col 39 of module ViewLate", { x: 3, y: 1 }],
    ]);
  });

  it.each([
    ["a function of Nat", "[n \\in 0..2 |-> n]", "[i \\in 0..2 |-> 3]", "NatId"],
    ["a filter of Nat", "{1}", "{3}", "{n \\in Nat : n > 5}"],
  ])(
    "skips a successor it can't compare with another under a VIEW, %s, as TLC's SetOfStates catches the TLCRuntimeException",
    async (_label, initial, first, second) => {
      const result = await check({
        source: [
          "---- MODULE Incomparable ----",
          "EXTENDS Naturals",
          "VARIABLES x, g",
          "NatId[n \\in Nat] == IF n = 0 THEN 0 ELSE NatId[n - 1] + 1",
          `Init == x = 0 /\\ g = ${initial}`,
          `Next == (x' = x /\\ g' = ${first}) \\/ (x' = x /\\ g' = ${second})`,
          "View == x",
          "Spec == Init /\\ [][Next]_<<x, g>>",
          "Prop == []<>(x = 0)",
          "====",
        ].join("\n"),
        config: "SPECIFICATION Spec\nVIEW View\nPROPERTY Prop",
      });
      expect([result.status, result.generatedStates, result.distinctStates]).toEqual([
        "success",
        3,
        1,
      ]);
    },
  );

  it.each([
    ["ViewMerged", []],
    ["ViewMergedOnward", ["  \\/ x = 3 /\\ x' = 6 /\\ y' = y"]],
  ])(
    "counts the states of the behavior graph for the temporal check of %s like TLC",
    async (name, steps) => {
      const counts: number[] = [];
      const result = await check({
        source: [
          `---- MODULE ${name} ----`,
          "EXTENDS Naturals",
          "VARIABLES x, y",
          "vars == <<x, y>>",
          "Init == x = 0 /\\ y = 0",
          "Next ==",
          "  \\/ x = 0 /\\ x' = 1 /\\ y' = 0",
          "  \\/ x = 0 /\\ x' = 2 /\\ y' = 1",
          "  \\/ x = 2 /\\ x' = 1 /\\ y' = y",
          "  \\/ x = 1 /\\ y = 0 /\\ x' = 5 /\\ y' = y",
          "  \\/ x = 1 /\\ y = 1 /\\ x' = 3 /\\ y' = y",
          ...steps,
          "Spec == Init /\\ [][Next]_vars /\\ WF_vars(Next)",
          "Prop == (x = 2) ~> (x = 5)",
          "View == x",
          "====",
        ].join("\n"),
        config: "SPECIFICATION Spec\nPROPERTY Prop\nVIEW View\nCHECK_DEADLOCK FALSE",
        onProgress: (progress) => {
          if (progress.kind === "liveness-started") counts.push(progress.states);
        },
      });
      expect(result.status).toBe("success");
      expect([result.generatedStates, result.distinctStates]).toEqual([5, 4]);
      expect(counts).toEqual([5]);
    },
  );

  it.each([
    ["a VIEW", undefined, VIEW_MERGE, "VIEW View", 2, 1, 1],
    ["SYMMETRY", 1_000_000, SYMMETRY_MERGE, SYMMETRY_CONFIG, 4, 2, 2],
  ])(
    "checks fairness at a state that %s merges with that state's own checks, not the stored state's, as TLC does, with maxSetSize %s",
    async (_reduction, maxSetSize, source, reduction, generated, distinct, graphStates) => {
      const counts: number[] = [];
      const result = await check({
        source,
        config: `SPECIFICATION Fair\nPROPERTY Served\n${reduction}\nCHECK_DEADLOCK FALSE`,
        maxSetSize,
        onProgress: (progress) => {
          if (progress.kind === "liveness-started") counts.push(progress.states);
        },
      });
      expect([result.status, result.generatedStates, result.distinctStates, counts]).toEqual([
        "success",
        generated,
        distinct,
        [graphStates],
      ]);
    },
  );

  it.each([
    ["a VIEW", undefined, VIEW_MERGE, "VIEW View", "0", 2, 1, 1],
    ["SYMMETRY", undefined, SYMMETRY_MERGE, SYMMETRY_CONFIG, "a", 4, 2, 2],
    ["SYMMETRY", 1_000_000, SYMMETRY_MERGE, SYMMETRY_CONFIG, "a", 4, 2, 2],
  ])(
    "finds the violation at a state that %s merges from that state's own checks, not the stored state's, as TLC does, with maxSetSize %s",
    async (
      _reduction,
      maxSetSize,
      source,
      reduction,
      initial,
      generated,
      distinct,
      graphStates,
    ) => {
      const counts: number[] = [];
      const result = await check({
        source,
        config: `SPECIFICATION Unfair\nPROPERTY Settles\n${reduction}\nCHECK_DEADLOCK FALSE`,
        maxSetSize,
        onProgress: (progress) => {
          if (progress.kind === "liveness-started") counts.push(progress.states);
        },
      });
      expect([
        result.status,
        result.violation?.trace.map((step) => [
          formatValue(step.state.p),
          formatValue(step.state.q),
        ]),
        result.violation?.loopStart,
        result.generatedStates,
        result.distinctStates,
        counts,
      ]).toEqual(["liveness-violation", [[initial, "0"]], 0, generated, distinct, [graphStates]]);
    },
  );

  it("reports the deadlock before the temporal property that fails in the same state", async () => {
    const checkConfig = async (name: string) => {
      const result = await checkGithub710(name);
      return [
        result.status,
        result.violation?.name,
        result.violation?.trace.map((step) => step.state.x),
      ];
    };
    expect(await checkConfig("Github710d")).toEqual(["deadlock", "deadlock", [0, 1, 2, 3]]);
    expect(await checkConfig("Github710dNoDeadlock")).toEqual([
      "property-violation",
      "NeverThree",
      [0, 1, 2, 3],
    ]);
  });

  it("reports a temporal property that fails as TLC adds the state that violates an action property to the behavior graph", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nVARIABLE x\nSpec == x \\in {0, 1} /\\ [][x' = IF x = 0 THEN 1 ELSE 0]_x\nAct == [][x' = 1]_x\nProp == [](x = 1 => [](x = 1))\n====",
      config: "SPECIFICATION Spec\nPROPERTY Act\nPROPERTY Prop",
    });
    expect([
      result.violation?.name,
      result.violation?.trace.map((step) => step.state.x),
      result.additionalViolation?.name,
      result.additionalViolation?.trace.map((step) => step.state.x),
    ]).toEqual(["Act", [1, 0], "Prop", [1, 0]]);
  });

  it.each<[string, string, string, number, string[]]>([
    [
      "leaves a variable unassigned",
      "x = 2 /\\ n' = 1",
      "",
      75,
      [
        "Successor state is not completely specified by action Bad of the next-state relation. The following variable is not defined: x.",
        "The behavior up to this point is:",
        "Temporal property Prop was violated.",
        "The following behavior constitutes a counter-example:",
        "The depth of the complete state graph search is 3.",
      ],
    ],
    [
      "fails to evaluate",
      "x = 2 /\\ x' = 3 /\\ n' = Head(<<>>)",
      "",
      255,
      [
        "Attempted to apply Head to the empty sequence.",
        "The behavior up to this point is:",
        "Temporal property Prop was violated.",
        "The following behavior constitutes a counter-example:",
        "The error occurred when TLC was evaluating the nested",
        "The depth of the complete state graph search is 3.",
      ],
    ],
    [
      "overflows the stack",
      "x = 2 /\\ x' = Rec(x) /\\ n' = n",
      "",
      255,
      [
        "This was a Java StackOverflowError. It was probably the result",
        "The behavior up to this point is:",
        "Temporal property Prop was violated.",
        "The following behavior constitutes a counter-example:",
        "The depth of the complete state graph search is 3.",
      ],
    ],
    [
      "fails an invariant's evaluation",
      "x = 2 /\\ x' = 3 /\\ n' = n",
      "INVARIANT Inv",
      76,
      [
        "Evaluating invariant Inv failed.",
        "The behavior up to this point is:",
        "Temporal property Prop was violated.",
        "The following behavior constitutes a counter-example:",
        "The depth of the complete state graph search is 4.",
        "The average outdegree of the complete state graph is 1 (minimum is 1, the maximum 1 and the 95th percentile is 1).",
      ],
    ],
    [
      "fails a constraint's evaluation",
      "x = 2 /\\ x' = 3 /\\ n' = n",
      "CONSTRAINT Inv",
      255,
      [
        "Attempted to apply Head to the empty sequence.",
        "The behavior up to this point is:",
        "Temporal property Prop was violated.",
        "The following behavior constitutes a counter-example:",
        "The error occurred when TLC was evaluating the nested",
        "The depth of the complete state graph search is 3.",
      ],
    ],
    [
      "fails an action property's evaluation",
      "x = 2 /\\ x' = 3 /\\ n' = n",
      "PROPERTY Act",
      255,
      [
        "Evaluating action property Act failed.",
        "The behavior up to this point is:",
        "Temporal property Prop was violated.",
        "The following behavior constitutes a counter-example:",
        "The error occurred when TLC was evaluating the nested",
        "The depth of the complete state graph search is 4.",
      ],
    ],
  ])(
    "reports a temporal property that a state violates after a step from it %s",
    async (_name, step, config, exitCode, headlines) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals, Sequences, TLC\nVARIABLES x, n\nRECURSIVE Rec(_)\nRec(i) == 1 + Rec(i + 1)\nInit == x = 0 /\\ n = 0\nGood == x < 2 /\\ x' = x + 1 /\\ n' = n\nBad == ${step}\nSpec == Init /\\ [][Good \\/ Bad]_<<x, n>>\nProp == [](x = 1 => [](x # 2))\nInv == x = 3 => Head(<<>>) = 1\nAct == [][x' = 3 => Head(<<>>) = 1]_x\n====`,
        config: `SPECIFICATION Spec\nPROPERTY Prop\n${config}`,
      });
      const printed = getPrintedResult(result).map((text) => text.split("\n")[0]);
      expect([
        result.failure?.exitCode,
        result.additionalViolation?.trace.map((traced) => traced.state.x),
        printed.filter((line) => !/^(State )?\d/.test(line)),
      ]).toEqual([exitCode, [0, 1, 2], headlines]);
    },
  );

  // Deviation from TLC: under -continue, TLC also reports an InvariantViolatedException and exits with 255.
  it("stops at a temporal property that fails as its state joins the behavior graph under -continue", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nVARIABLE x\nSpec == x \\in {0, 1} /\\ [][x' = IF x = 0 THEN 1 ELSE 0]_x\nProp == [](x = 1 => [](x = 1))\n====",
      config: "SPECIFICATION Spec\nPROPERTY Prop",
      isContinued: true,
    });
    expect([
      result.status,
      result.violation?.name,
      result.violation?.trace.map((step) => step.state.x),
      result.failure,
    ]).toEqual(["property-violation", "Prop", [1, 0], undefined]);
  });

  it("finds a violation of a safety-like property early unless TLC is 1.7.4", async () => {
    const master = await checkGithub710("Github710d", "master");
    expect(master.additionalViolation?.name).toBe("NeverThree");
    const release = await checkGithub710("Github710d", "1.7.4");
    expect(release.additionalViolation?.name).toBeUndefined();
  });

  it.each(["master", "1.7.4"] satisfies TlcVersion[])(
    "evaluates a constant conjunct of a temporal property in TLC %s",
    async (version) => {
      const result = check({
        source:
          "---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nNext == x' = 1 - x\nSpec == Init /\\ [][Next]_x\nP == <>[](x = 1 /\\ (1 \\div 0) > 0)\n====",
        config: "SPECIFICATION Spec\nPROPERTY P",
        version,
      });
      await expect(result).rejects.toThrow(
        `${getUnexpectedException("tlc2.tool.EvalException")}The second argument of \\div is 0.`,
      );
    },
  );

  it("evaluates in each state a call whose definition ignores its variable argument, as TLC's level bound counts the argument", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Naturals, Sequences\nVARIABLE x\nG(v) == Head(<<>>) = 1\nInit == x = 0\nNext == x < 4 /\\ x' = x + 1\nProp == <>(x = 3 /\\ G(x))\n====",
      config: "INIT Init\nNEXT Next\nPROPERTY Prop",
    });
    expect([
      result.status,
      result.failure?.message,
      result.failure?.trace?.map((step) => step.state.x),
      result.failure?.liveCallStack
        ?.filter((expression, index, stack) => expression !== stack[index - 1])
        .map((expression) => {
          const range = expression.location.range;
          return `${range?.start.line}.${range?.start.column}-${range?.end.line}.${range?.end.column}`;
        }),
    ]).toEqual([
      "error",
      "Attempted to apply Head to the empty sequence.",
      [0, 1, 2],
      ["7.12-7.24", "7.21-7.24", "4.9-4.22", "4.9-4.18"],
    ]);
  });

  it.each([
    [
      "Bad == x < 3 /\\ 1 \\div (x - x) = 0",
      "The second argument of \\div is 0.",
      [
        "Line 4, column 8 to line 4, column 34 in M",
        "Line 4, column 17 to line 4, column 34 in M",
        "Line 4, column 17 to line 4, column 30 in M",
      ],
    ],
    [
      "Bad == CHOOSE v \\in {} : TRUE",
      "Attempted to compute the value of an expression of form\nCHOOSE x \\in S: P, but no element of S satisfied P.\nline 4, col 8 to line 4, col 29 of module M",
      ["Line 4, column 8 to line 4, column 29 in M"],
    ],
  ])(
    "keeps the reference in [] of %s as TLC's implied invariant does",
    async (definition, message, frames) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\n${definition}\nProp == []Bad\nInit == x = 0\nNext == x' = (x + 1) % 3\n====`,
        config: "INIT Init\nNEXT Next\nPROPERTY Prop",
      });
      expect([result.failure?.message, formatCallStackLines(result)]).toEqual([
        message,
        [
          "Line 6, column 9 to line 6, column 13 in M",
          "Line 5, column 11 to line 5, column 13 in M",
          ...frames,
        ],
      ]);
    },
  );

  it("evaluates a constant part of a definition a temporal property calls at startup, as TLC expands the call", async () => {
    const printed: string[] = [];
    const result = await check({
      source:
        '---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLE x\nS(v) == v < 0 /\\ PrintT("s")\nInit == x = 0\nNext == x < 4 /\\ x\' = x + 1\nProp == <>[]~S(x)\n====',
      config: "INIT Init\nNEXT Next\nPROPERTY Prop\nCHECK_DEADLOCK FALSE",
      onPrint: (text) => printed.push(String(text)),
    });
    expect([result.status, printed]).toEqual(["success", ['"s"']]);
  });

  it.each([
    [
      "a guard SANY levels constant that reads a variable",
      'IF PrintT(<<"g", w>>) THEN K(1) ELSE FALSE',
      "success",
      [
        '<<"K", 1>>',
        '<<"K", 1>>',
        '<<"g", 0>>',
        '<<"K", 1>>',
        '<<"g", 0>>',
        '<<"K", 1>>',
        '<<"g", 1>>',
        '<<"K", 1>>',
        '<<"g", 1>>',
        '<<"K", 1>>',
      ],
    ],
    [
      "a state-level guard that prints before it reads a variable",
      'IF PrintT("g") /\\ w = 0 THEN K(1) ELSE TRUE',
      "success",
      [
        '"g"',
        '"g"',
        '<<"K", 1>>',
        '<<"K", 1>>',
        '"g"',
        '<<"K", 1>>',
        '"g"',
        '<<"K", 1>>',
        '"g"',
        '"g"',
      ],
    ],
    [
      "a state-level guard that is false without reading a variable",
      "IF FALSE /\\ w = 0 THEN K(1) ELSE w = 0",
      "liveness-violation",
      [],
    ],
  ])(
    "evaluates %s on no state as it translates the property, as TLC's Liveness#astToLive tries every IF guard",
    async (_title, condition, status, expected) => {
      const printed: string[] = [];
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLE w\nK(a) == PrintT(<<"K", a>>)\nInit == w = 0\nNext == w' = (w + 1) % 2\nSpec == Init /\\ [][Next]_w\nLive == []<>(${condition})\n====`,
        config: "SPECIFICATION Spec\nPROPERTY Live\nCHECK_DEADLOCK FALSE",
        onPrint: (text) => printed.push(String(text)),
      });
      expect([result.status, printed]).toEqual([status, expected]);
    },
  );

  it("finds the level of a spec whose initial predicate calls a recursive LET operator", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == LET RECURSIVE Loop(_)\n            Loop(i) == IF i < 1 THEN Loop(i + 1) ELSE i\n        IN  x = Loop(0)\nSpec == Init /\\ [][x' = x]_x\n====",
      config: "SPECIFICATION Spec",
    });
    expect([result.status, result.distinctStates]).toEqual(["success", 1]);
  });

  it("finds the level of a spec whose initial predicate uses a recursive LET constant", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nVARIABLE x\nInit == LET RECURSIVE Loop\n            Loop == IF FALSE THEN Loop ELSE <<>>\n        IN  \\E loop \\in {Loop} : x = 1\nSpec == Init /\\ [][x' = x]_x\n====",
      config: "SPECIFICATION Spec",
    });
    expect([result.status, result.distinctStates]).toEqual(["success", 1]);
  });

  it("leaves a recursive operator a temporal property calls through an operator argument unexpanded, as TLC does", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Naturals\nVARIABLE s\nRECURSIVE RecOp(_)\nRecOp(n) == IF n = 0 THEN TRUE ELSE RecOp(n - 1)\nA == INSTANCE Abstract\nInit == s = 0\nNext == s' = (s + 1) % 3\nProp == A!Double(RecOp, s)\nLive == LET RECURSIVE L(_)\n            L(n) == IF n = 0 THEN TRUE ELSE L(n - 1)\n        IN  A!Double(L, s)\n====",
      config: "INIT Init\nNEXT Next\nPROPERTY Prop Live",
      loadModule: (name) =>
        name === "Abstract"
          ? "---- MODULE Abstract ----\nVARIABLE s\nAlways(ns(_), a) == [](ns(a))\nDouble(ns(_), a) == Always(ns, a)\n===="
          : undefined,
    });
    expect([result.status, result.distinctStates]).toEqual(["success", 3]);
  });

  it("evaluates a constant part of a violated temporal property again as it names the property, as TLC translates the property again", async () => {
    const printed: string[] = [];
    const result = await check({
      source:
        '---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLE x\nS(v) == v < 0 /\\ PrintT("s")\nInit == x = 0\nNext == x < 4 /\\ x\' = x + 1\nProp == <>S(x)\n====',
      config: "INIT Init\nNEXT Next\nPROPERTY Prop\nCHECK_DEADLOCK FALSE",
      onPrint: (text) => printed.push(String(text)),
    });
    expect([
      result.status,
      result.violation?.name,
      printed,
      result.violation?.trace[0].output,
    ]).toEqual(["liveness-violation", "Prop", ['"s"'], ['"s"']]);
  });

  it("checks a property that calls a recursive operator with a variable", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Naturals\nVARIABLE s\nRECURSIVE RecOp(_)\nRecOp(n) == IF n = 0 THEN TRUE ELSE RecOp(n - 1)\nInit == s = 0\nNext == s' = (s + 1) % 3\nProp == []RecOp(s)\n====",
      config: "INIT Init\nNEXT Next\nPROPERTY Prop",
    });
    expect([result.status, result.generatedStates, result.distinctStates]).toEqual([
      "success",
      4,
      3,
    ]);
  });

  it("checks a property that calls a recursive LET operator", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nNext == x' = (x + 1) % 3\nSpec == Init /\\ [][Next]_x /\\ WF_x(Next)\nLive == LET RECURSIVE G(_)\n            G(n) == IF n = 0 THEN x ELSE G(n - 1)\n        IN  []<>(G(2) = 2)\n====",
      config: "SPECIFICATION Spec\nPROPERTY Live",
    });
    expect([result.status, result.distinctStates]).toEqual(["success", 3]);
  });

  it("levels a property's conjunct by the bound TLC finds through the operators it calls", async () => {
    const getCheck = (property: string) =>
      check({
        source: [
          "---- MODULE M ----",
          "EXTENDS TLCExt",
          "VARIABLE x",
          "Test == PickSuccessor(TRUE)",
          "Spec == x = TRUE /\\ [][UNCHANGED x]_x",
          `Prop == ${property}`,
          "====",
        ].join("\n"),
        config: "SPECIFICATION Spec\nPROPERTY Prop",
      });
    await expect(getCheck("[](x /\\ Test)")).rejects.toThrow(
      "Temporal formulas containing actions must be of forms <>[]A or []<>A.",
    );
    expect((await getCheck("[](x /\\ TRUE)")).status).toBe("success");
  });

  it("finds the level of a call from the levels SANY gives its operator, not by expanding it", async () => {
    const operators = Array.from(
      { length: 14 },
      (_value, index) => `Op${index + 1}(n) == Op${index}(IF n = 0 THEN n ELSE n)`,
    );
    const getStatus = async (fairness: string) =>
      (
        await check({
          source: [
            "---- MODULE M ----",
            "EXTENDS Naturals",
            "VARIABLE x",
            "Op0(n) == n = 0",
            ...operators,
            "Next == x' = 1 - x",
            `Spec == x = 0 /\\ [][Next]_x${fairness}`,
            "Live == []<>Op14(x)",
            "====",
          ].join("\n"),
          config: "SPECIFICATION Spec\nPROPERTY Live",
        })
      ).status;
    expect(await getStatus(" /\\ WF_x(Next)")).toBe("success");
    expect(await getStatus("")).toBe("liveness-violation");
  });

  it.each([
    ["a property's conjunction", "Spec", "Prop == LET RECURSIVE F F == F /\\ <>(x = 1) IN F"],
    ["a property's IF", "Spec", "Prop == LET RECURSIVE F F == IF x = 0 THEN <>(x = 1) ELSE F IN F"],
    ["a property's []", "Spec", "Prop == LET RECURSIVE F F == <>(x = 1) /\\ []F IN F"],
    [
      "the specification's fairness",
      "Fair",
      "Fair == LET RECURSIVE F F == F /\\ WF_x(Next) IN Init /\\ [][Next]_x /\\ F\nProp == <>(x = 1)",
    ],
  ])(
    "reports a stack overflow for a zero-argument recursive LET definition in %s as TLC does",
    async (_title, specification, definitions) => {
      const error = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nNext == x' = (x + 1) % 3\nSpec == Init /\\ [][Next]_x /\\ WF_x(Next)\n${definitions}\n====`,
        config: `SPECIFICATION ${specification}\nPROPERTY Prop`,
      }).catch((innerError: unknown) => innerError);
      expect(error instanceof TlaError && [error.message, getErrorExitCode(error)]).toEqual([
        STACK_OVERFLOW_MESSAGE,
        255,
      ]);
    },
  );

  const getSpinSource = (definitions: string) =>
    `---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\nRECURSIVE Spin(_)\nSpin(n) == IF n = -1 THEN 0 ELSE Spin(n + 1)\nInit == x = 0\n${definitions}\n====`;
  const getFailedSpinSource = (next: string) =>
    `---- MODULE M ----\nEXTENDS Integers\nVARIABLES x, y\nvars == <<x, y>>\nRECURSIVE Spin(_)\nSpin(n) == IF n = -1 THEN 0 ELSE Spin(n + 1)\nInit == x = 0 /\\ y = 0\n${next}\nSpec == Init /\\ [][Next]_vars\nProp == []<>(IF x = 0 THEN Spin(x) = 0 ELSE TRUE)\n====`;

  it.each([
    [
      "a property",
      "Next == x' = (x + 1) % 3\nSpec == Init /\\ [][Next]_x\nProp == []<>(Spin(x) = 0)",
      "",
      2,
    ],
    [
      "the fairness",
      "Next == x' = (x + 1) % 3\nSpec == Init /\\ [][Next]_x /\\ WF_x(Next /\\ Spin(x') = 0)\nProp == <>[](x \\in 0..2)",
      "",
      2,
    ],
    [
      "a property at a state without successors",
      "Next == x < 0 /\\ x' = x\nSpec == Init /\\ [][Next]_x\nProp == []<>(Spin(x) = 0)",
      "\nCHECK_DEADLOCK FALSE",
      1,
    ],
  ])(
    "reports a stack overflow in %s as it adds a state to the behavior graph like TLC",
    async (_title, definitions, config, states) => {
      const result = await check({
        source: getSpinSource(definitions),
        config: `SPECIFICATION Spec\nPROPERTY Prop${config}`,
      });
      expect([
        result.status,
        result.failure?.message,
        result.failure?.exitCode,
        result.failure?.trace.map((step) => step.state.x),
        result.outDegrees,
        result.generatedStates,
        result.distinctStates,
      ]).toEqual(["error", STACK_OVERFLOW_MESSAGE, 255, [0], undefined, states, states]);
    },
  );

  it.each([
    [
      "an invariant violation",
      "Next == x' = x + 1\nSpec == Init /\\ [][Next]_x\nInv == x < 1\nProp == []<>(IF x = 0 THEN Spin(x) = 0 ELSE TRUE)",
      "\nINVARIANT Inv",
      "invariant-violation",
      [0, 1],
    ],
    [
      "an invariant violation with fairness",
      "Next == x' = x + 1\nSpec == Init /\\ [][Next]_x /\\ WF_x(Next /\\ Spin(x') = 0)\nInv == x < 1\nProp == <>[](x \\in Nat)",
      "\nINVARIANT Inv",
      "invariant-violation",
      [0, 1],
    ],
    [
      "a deadlock",
      "Next == x < 0 /\\ x' = x\nSpec == Init /\\ [][Next]_x\nProp == []<>(Spin(x) = 0)",
      "",
      "deadlock",
      [0],
    ],
  ])(
    "ignores a stack overflow in the behavior graph after %s like TLC",
    async (_title, definitions, config, status, trace) => {
      const result = await check({
        source: getSpinSource(definitions),
        config: `SPECIFICATION Spec\nPROPERTY Prop${config}`,
      });
      expect([
        result.status,
        result.violation?.trace.map((step) => step.state.x),
        result.liveCallStack,
      ]).toEqual([status, trace, undefined]);
    },
  );

  it.each([
    [
      "a failure of the next-state relation",
      "Next == x' = 1 \\div x /\\ y' = y",
      "",
      255,
      [
        "The second argument of \\div is 0.",
        "The behavior up to this point is:",
        "1: <Initial predicate>\n/\\ x = 0\n/\\ y = 0\n",
        "The error occurred when TLC was evaluating the nested\nexpressions at the following positions:\n0. Line 8, column 9 to line 8, column 31 in M\n1. Line 8, column 9 to line 8, column 21 in M\n2. Line 8, column 14 to line 8, column 21 in M\n\n",
        "1 states generated, 1 distinct states found, 0 states left on queue.",
        "The depth of the complete state graph search is 1.",
      ],
    ],
    [
      "an incomplete successor",
      "Next == x' = x + 1",
      "\nCHECK_DEADLOCK FALSE",
      75,
      [
        "Successor state is not completely specified by the next-state action. The following variable is not defined: y.\n",
        "The behavior up to this point is:",
        "1: <Initial predicate>\n/\\ x = 0\n/\\ y = 0\n",
        "2: <Next line 8, col 9 to line 8, col 18 of module M>\n/\\ x = 1\n/\\ y = null\n",
        "2 states generated, 1 distinct states found, 0 states left on queue.",
        "The depth of the complete state graph search is 1.",
      ],
    ],
  ])(
    "ignores a stack overflow in the behavior graph after %s like TLC",
    async (_title, next, config, exitCode, printed) => {
      const result = await check({
        source: getFailedSpinSource(next),
        config: `SPECIFICATION Spec\nPROPERTY Prop${config}`,
      });
      expect([result.failure?.exitCode, getPrintedResult(result)]).toEqual([exitCode, printed]);
    },
  );

  it.each([
    [
      "a failure of the next-state relation",
      "Next == x' = 1 \\div x /\\ y' = y",
      ["The second argument of \\div is 0.", "The behavior up to this point is:"],
      [],
      1,
    ],
    [
      "an incomplete successor (without the exception of TLC's Worker#doPostCondition)",
      "Next == x' = x + 1",
      [
        "Successor state is not completely specified by the next-state action. The following variable is not defined: y.\n",
        "The behavior up to this point is:",
      ],
      ["2: <Next line 8, col 9 to line 8, col 18 of module M>\n/\\ x = 1\n/\\ y = null\n"],
      2,
    ],
  ])(
    "reports a stack overflow in the behavior graph under -continue after %s like TLC",
    async (_title, next, failure, step, generated) => {
      const progress: CheckProgress[] = [];
      const result = await check({
        source: getFailedSpinSource(next),
        config: "SPECIFICATION Spec\nPROPERTY Prop\nCHECK_DEADLOCK FALSE",
        isContinued: true,
        onProgress: (item) => {
          if (item.kind === "failure") progress.push(item);
        },
      });
      const initial = "1: <Initial predicate>\n/\\ x = 0\n/\\ y = 0\n";
      expect([result.failure?.exitCode, getPrintedResult(result, progress)]).toEqual([
        255,
        [
          ...failure,
          initial,
          ...step,
          STACK_OVERFLOW_MESSAGE,
          "The behavior up to this point is:",
          initial,
          `${generated} states generated, 1 distinct states found, 0 states left on queue.`,
          "The depth of the complete state graph search is 1.",
        ],
      ]);
    },
  );

  const checkContinuedDeadlock = async (fault: string) => {
    const violations: unknown[] = [];
    const result = await check({
      source: getSpinSource(
        `Next == x < 0 /\\ x' = x\nSpec == Init /\\ [][Next]_x\nProp == []<>(${fault})`,
      ),
      config: "SPECIFICATION Spec\nPROPERTY Prop",
      isContinued: true,
      onProgress: (progress) => {
        if (progress.kind === "violation") {
          violations.push([progress.status, progress.violation.trace.map((step) => step.state.x)]);
        }
      },
    });
    return [violations, result.failure?.exitCode, getPrintedResult(result)];
  };

  it("reports a stack overflow in the behavior graph after a deadlock under -continue like TLC", async () => {
    expect(await checkContinuedDeadlock("Spin(x) = 0")).toEqual([
      [["deadlock", [0]]],
      255,
      [
        STACK_OVERFLOW_MESSAGE,
        "The behavior up to this point is:",
        "1: <Initial predicate>\nx = 0\n",
        "1 states generated, 1 distinct states found, 0 states left on queue.",
        "The depth of the complete state graph search is 1.",
      ],
    ]);
  });

  it("reports a failure in the behavior graph after a deadlock once under -continue, where TLC's replay reports the deadlock again and exits with 11", async () => {
    expect(await checkContinuedDeadlock("(CHOOSE e \\in {x} : e > 5) = 0")).toEqual([
      [["deadlock", [0]]],
      255,
      [
        "The error occurred when TLC was evaluating the nested\nexpressions at the following positions:\n0. Line 9, column 14 to line 9, column 43 in M\n1. Line 9, column 15 to line 9, column 38 in M\n\n",
        `${getUnexpectedException("java.lang.RuntimeException")}Attempted to compute the value of an expression of form\nCHOOSE x \\in S: P, but no element of S satisfied P.\nline 9, col 15 to line 9, col 38 of module M`,
        "The behavior up to this point is:",
        "1: <Initial predicate>\nx = 0\n",
        "1 states generated, 1 distinct states found, 0 states left on queue.",
        "The depth of the complete state graph search is 1.",
        "The average outdegree of the complete state graph is 0 (minimum is 0, the maximum 0 and the 95th percentile is 0).",
      ],
    ]);
  });

  it("reruns a failed liveness check in the order of the successor set it grew, as TLC's call stack names Next", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Integers, Sequences\nVARIABLES m, t, s\nvars == <<m, t, s>>\nInit == m = <<1, 2, 3>> /\\ t = <<0, FALSE>> /\\ s = <<1>>\nNext ==\n  \\/ m' = [m EXCEPT ![1] = 4] /\\ UNCHANGED <<t, s>>\n  \\/ m' = [m EXCEPT ![1] = m[2], ![2] = m[1]] /\\ UNCHANGED <<t, s>>\n  \\/ t' = [t EXCEPT ![1] = 0] /\\ UNCHANGED <<m, s>>\n  \\/ t' = <<t[2], t[1]>> /\\ UNCHANGED <<m, s>>\n  \\/ t' = <<(t[1] + 1) % 3, ~t[2]>> /\\ UNCHANGED <<m, s>>\n  \\/ s' = [s EXCEPT ![Len(s)] = (@ + 1) % 3] /\\ UNCHANGED <<m, t>>\n  \\/ Len(s) < 3 /\\ s' = <<Head(s)>> \\o s /\\ UNCHANGED <<m, t>>\n  \\/ Len(s) < 3 /\\ s' = Append(s, 0) /\\ UNCHANGED <<m, t>>\n  \\/ Len(s) < 2 /\\ s' = s \\o s /\\ UNCHANGED <<m, t>>\nSpec == Init /\\ [][Next]_vars /\\ WF_vars(Next)\nLive == []<>(s # <<>>)\n====",
      config: "SPECIFICATION Spec\nPROPERTY Live",
    });
    expect([result.failure?.exitCode, getPrintedResult(result)]).toEqual([
      255,
      [
        "The error occurred when TLC was evaluating the nested\nexpressions at the following positions:\n0. Line 16, column 42 to line 16, column 45 in M\n1. Line 7, column 3 to line 15, column 52 in M\n2. Line 10, column 6 to line 10, column 46 in M\n3. Line 10, column 6 to line 10, column 24 in M\n\n",
        `${getUnexpectedException("java.lang.RuntimeException")}Attempted to check equality of integer 0 with non-integer:\nFALSE`,
        "The behavior up to this point is:",
        "1: <Initial predicate>\n/\\ m = <<1, 2, 3>>\n/\\ s = <<1>>\n/\\ t = <<0, FALSE>>\n",
        "10 states generated, 8 distinct states found, 7 states left on queue.",
        "The depth of the complete state graph search is 2.",
        "The average outdegree of the complete state graph is 7 (minimum is 7, the maximum 7 and the 95th percentile is 7).",
      ],
    ]);
  });

  it.each([
    ["[][x' >= x]_vars", 1],
    ['[][x\' >= x \\/ TLCGet("level") < 0]_vars', undefined],
  ])(
    "checks LET H == %s IN H as the action property H under coverage %j, as TLC's SpecProcessor expands the LET",
    async (box, coverage) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLES x, y\nvars == <<x, y>>\nInc == x < 3 /\\ x' = x + 1 /\\ y' = y\nDec == x > 0 /\\ x' = x - 1 /\\ y' = y\nInit == x = 0 /\\ y \\in {0, 1}\nSpec == Init /\\ [][Inc \\/ Dec]_vars\nProp == LET H == ${box} IN H\n====`,
        config: "SPECIFICATION Spec\nPROPERTY Prop\nCHECK_DEADLOCK FALSE",
        coverage,
      });
      expect([
        result.status,
        result.violation?.name,
        result.violation?.trace.length,
        result.generatedStates,
        result.distinctStates,
      ]).toEqual(["liveness-violation", "H", 3, 6, 5]);
    },
  );

  it("takes the next-state relation of Spec == LET N == [][Inc \\/ Dec]_vars IN Init /\\ N under coverage, as TLC's SpecProcessor expands the LET", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Integers\nVARIABLES x, y\nvars == <<x, y>>\nInc == x < 3 /\\ x' = x + 1 /\\ y' = y\nDec == x > 0 /\\ x' = x - 1 /\\ y' = y\nInit == x = 0 /\\ y \\in {0, 1}\nSpec == LET N == [][Inc \\/ Dec]_vars IN Init /\\ N\nInv == x < 3\n====",
      config: "SPECIFICATION Spec\nINVARIANT Inv\nCHECK_DEADLOCK FALSE",
      coverage: 1,
    });
    expect([
      result.status,
      result.violation?.trace.length,
      result.generatedStates,
      result.distinctStates,
    ]).toEqual(["invariant-violation", 4, 9, 7]);
  });

  it.each([
    [
      "---- MODULE A ----\nVARIABLE x\nINSTANCE Inner\n====",
      "line 3, col 1 to line 3, col 14 of module A",
    ],
    ["---- MODULE B ----\nEXTENDS Mid\n====", "line 4, col 1 to line 4, col 14 of module Mid"],
    [
      "---- MODULE C ----\nVARIABLE y\n  INSTANCE Mid\n    WITH x <- y\n====",
      "line 3, col 3 to line 4, col 15 of module C",
    ],
    [
      "---- MODULE D ----\nVARIABLE x\nLOCAL INSTANCE Inner\n====",
      "line 3, col 1 to line 3, col 20 of module D",
    ],
  ])(
    "locates the unfair Spec that %j instantiates at the INSTANCE that substitutes into it, as SANY builds the OpDefNode TLC names there",
    async (source, location) => {
      const result = await check({
        source,
        config: "SPECIFICATION Spec\nPROPERTY Live\nCHECK_DEADLOCK FALSE",
        loadModule: (name) =>
          name === "Inner"
            ? "---- MODULE Inner ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nNext == x = 0 /\\ x' = 1\nSpec == Init /\\ [][Next]_x\nLive == <>[](x = 0)\n===="
            : name === "Mid"
              ? "---- MODULE Mid ----\nVARIABLE x\n\nINSTANCE Inner\n===="
              : undefined,
      });
      expect(result.violation?.warning?.text).toBe(
        `The stuttering counterexample above may be caused by the absence of a fairness constraint in the behavior specification Spec defined at ${location}. To rule out such counterexamples, conjoin a suitable fairness constraint to Spec (compare Chapter 8, page 87ff of Specifying Systems at https://lamport.azurewebsites.net/tla/book.html).`,
      );
    },
  );

  it("does not end a cycle of two states under a VIEW with Stuttering, which breaks the fairness of A", async () => {
    const result = await check({
      source:
        "---- MODULE Spec ----\nEXTENDS Naturals\nVARIABLES x, y\nInit == x = 0 /\\ y = FALSE\nA == x' = 1 - x /\\ UNCHANGED y\nB == x' = 0 /\\ y' = TRUE\nSpec == Init /\\ [][A \\/ B]_<<x, y>> /\\ WF_<<x, y>>(A) /\\ WF_<<x, y>>(B)\nView == x\nProp == <>[]y\n====",
      config: "SPECIFICATION Spec\nPROPERTY Prop\nVIEW View",
    });
    expect([
      result.violation?.name,
      result.violation?.trace.map((step) => step.state.x),
      result.violation?.loopStart,
    ]).toEqual(["Prop", [0, 1, 0], 0]);
    expect(getPrintedResult(result).filter((text) => text.includes("Stuttering"))).toEqual([]);
  });

  it("warns of a tautology when the spec names a property a <- substitutes, as TLC tags the name the spec writes", async () => {
    const warnings: string[] = [];
    await check({
      source:
        "---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nNext == x' = 1 - x\nLive == WF_x(Next)\nLive2 == WF_x(Next)\nSpec == Init /\\ [][Next]_x /\\ Live\n====",
      config: "SPECIFICATION Spec\nPROPERTY Live\nCONSTANT Live <- Live2",
      onProgress: (progress) => {
        if (progress.kind === "warning") warnings.push(progress.text);
      },
    });
    expect(warnings).toEqual([
      "Implied-temporal checking is a tautology.\nThe temporal formula Live at line 7, col 1 to line 7, col 19 of module M equals\nthe fairness constraints of the behavior specification Spec at line 8, col 1 to line 8, col 34 of module M.\nTherefore, checking whether Spec => Live using TLC will never result in a violation of Live.",
    ]);
  });

  it.each([
    [
      "holds",
      "[]<>(x <= K)",
      [
        "Model checking completed. No error has been found.\n  Estimates of the probability that TLC did not check all reachable states\n  because two distinct states had the same fingerprint:\n  calculated (optimistic):  val = 2.8E-18",
        "17 states generated, 4 distinct states found, 0 states left on queue.",
        "The depth of the complete state graph search is 2.",
        "The average outdegree of the complete state graph is 1 (minimum is 0, the maximum 3 and the 95th percentile is 3).",
      ],
    ],
    [
      "fails",
      "[]<>(x > K)",
      [
        "Temporal property Prop was violated.\n",
        "The following behavior constitutes a counter-example:\n",
        "1: <Initial predicate>\nx = 0\n",
        "2: Stuttering",
        "The stuttering counterexample above may be caused by the absence of a fairness constraint in the behavior specification Spec defined at line 5, col 1 to line 5, col 34 of module Fa. To rule out such counterexamples, conjoin a suitable fairness constraint to Spec (compare Chapter 8, page 87ff of Specifying Systems at https://lamport.azurewebsites.net/tla/book.html).",
        "17 states generated, 4 distinct states found, 0 states left on queue.",
        "The depth of the complete state graph search is 2.",
      ],
    ],
  ])(
    "searches a complete graph whose property %s, as TLC does",
    async (_title, property, printed) => {
      const result = await check({
        source: `---- MODULE Fa ----\nEXTENDS Naturals\nCONSTANT K\nVARIABLE x\nSpec == x = 0 /\\ [][x' \\in 0..K]_x\nProp == ${property}\n====`,
        config: "SPECIFICATION Spec\nCONSTANT K = 3\nPROPERTY Prop",
      });
      expect(getPrintedResult(result)).toEqual(printed);
    },
  );

  it("names the violated property of a long lasso whose other property holds, as TLC does", async () => {
    const result = await check({
      source:
        "---- MODULE Fa ----\nEXTENDS Naturals\nCONSTANT K\nVARIABLES x, b\nNext == (x < K /\\ x' = x + 1 /\\ UNCHANGED b) \\/ (x = K /\\ b' = ~b /\\ UNCHANGED x)\nSpec == x = 0 /\\ b = FALSE /\\ [][Next]_<<x, b>> /\\ WF_<<x, b>>(Next)\nSettles == []<>[](x = K)\nReturns == []<>(x = 0)\n====",
      config: "SPECIFICATION Spec\nCONSTANT K = 1600\nPROPERTY Settles Returns",
    });
    expect([
      result.status,
      result.violation?.properties,
      result.violation?.trace.length,
      result.violation?.loopStart,
    ]).toEqual(["liveness-violation", ["Returns"], 1602, 1600]);
  });
});

describe("_PERIODIC matches TLC", () => {
  it.each([
    ["False", "periodic-violation", undefined, []],
    [
      "Divided",
      "error",
      255,
      [`${getUnexpectedException("tlc2.tool.EvalException")}The second argument of \\div is 0.`],
    ],
    [
      "Number",
      "error",
      255,
      [
        `${getUnexpectedException("java.lang.RuntimeException")}Attempted to compare equality of boolean FALSE with non-boolean:\n42`,
      ],
    ],
    [
      "State",
      "error",
      255,
      [
        `${getUnexpectedException("java.lang.RuntimeException")}In evaluation, the identifier x is either undefined or not an operator.\nline 11, col 10 to line 11, col 10 of module Chain`,
      ],
    ],
  ])(
    "stops at the first periodic work when _PERIODIC %s isn't TRUE and prints what TLC prints",
    async (name, status, exitCode, messages) => {
      let now = 0;
      const result = await checkWithClock(
        {
          source: CHAIN,
          config: `INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE\n_PERIODIC ${name}`,
          onPrint: () => {
            now += 100;
          },
        },
        { now: () => now },
      );
      expect([result.status, result.failure?.exitCode, getPrintedResult(result)]).toEqual([
        status,
        exitCode,
        [
          ...messages,
          "31 states generated, 31 distinct states found, 1 states left on queue.",
          "The depth of the complete state graph search is 31.",
        ],
      ]);
    },
  );

  it("evaluates _PERIODIC after the periodic liveness check and before the progress line", async () => {
    let now = 0;
    const events: string[] = [];
    await checkWithClock(
      {
        source: CHAIN,
        config: "SPECIFICATION Spec\nPROPERTY Live\nCHECK_DEADLOCK FALSE\n_PERIODIC Printed",
        onPrint: (text) => {
          now += 100;
          if (text.startsWith("<<")) events.push(text);
        },
        onProgress: (progress) => {
          if (progress.kind === "liveness-started")
            events.push(`${progress.kind} ${progress.states}`);
          if (progress.kind === "liveness-finished" || progress.kind === "progress")
            events.push(progress.kind);
        },
      },
      { now: () => now },
    );
    expect(events.slice(0, 4)).toEqual([
      "liveness-started 30",
      "liveness-finished",
      '<<"periodic", 31>>',
      "progress",
    ]);
  });

  it("evaluates _PERIODIC in TLC's empty state, whose level is 1", async () => {
    let now = 0;
    const result = await checkWithClock(
      {
        source: CHAIN,
        config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE\n_PERIODIC Leveled",
        onPrint: () => {
          now += 100;
        },
      },
      { now: () => now },
    );
    expect(result.status).toBe("success");
  });

  it("sets every worker's register from _PERIODIC with -workers 2, as TLC's main thread does, in TLCGet(\"all\")", async () => {
    let now = 0;
    const printed: string[] = [];
    const result = await checkWithClock(
      {
        source:
          '---- MODULE P ----\nEXTENDS Naturals, TLC, TLCExt\nVARIABLE x\nASSUME TLCSet(1, 0)\nInit == x = 0\nNext == x\' = x + 1\nStop == x >= 0 /\\ (TLCGetOrDefault(2, 0) = 9 => TLCSet("exit", TRUE))\nPeriodic == TLCSet(2, 9)\nPost == PrintT(TLCGet("all"))\n====',
        config:
          "INIT Init\nNEXT Next\nINVARIANT Stop\n_PERIODIC Periodic\nPOSTCONDITION Post\nCHECK_DEADLOCK FALSE",
        workers: 2,
        onPrint: (text) => printed.push(text),
      },
      { now: () => (now += 1) },
    );
    expect([result.status, printed]).toEqual(["success", ["<<<<0, 0>>, <<9, 9>>>>"]]);
  });
});

describe("a fair action that Next splits into matches TLC", () => {
  // TLC's default set bound, given explicitly, keeps the search on the interpreter.
  const checkFair = (definitions: string, config = "SPECIFICATION Spec\nPROPERTY Prop") =>
    check({
      source: `---- MODULE M ----\nEXTENDS Naturals, TLC\n${definitions}\n====`,
      config,
      maxSetSize: 1_000_000,
    });
  const getRun = (result: Awaited<ReturnType<typeof check>>) => [
    result.status,
    result.violation?.trace.map((step) => step.state.x),
    result.violation?.loopStart,
    result.generatedStates,
    result.distinctStates,
  ];

  it("finds the action enabled where a constraint excludes its step, as Tool#enabled ignores the constraint", async () => {
    const result = await checkFair(
      "VARIABLE x\nA == x' = x + 1\nB == x = 2 /\\ x' = 0\nNext == A \\/ B\nSpec == x = 0 /\\ [][Next]_x /\\ WF_x(A)\nProp == []<>(x = 0)\nBound == x <= 2",
      "SPECIFICATION Spec\nPROPERTY Prop\nCONSTRAINT Bound",
    );
    expect(getRun(result)).toEqual(["success", undefined, undefined, 5, 3]);
  });

  it("takes no step of an action whose steps leave the subscript unchanged", async () => {
    const result = await checkFair(
      "VARIABLES x, y\nA == x' = x /\\ y' = 1 - y\nSpec == x = 0 /\\ y = 0 /\\ [][A]_<<x, y>> /\\ WF_x(A)\nProp == []<>(y = 1)",
    );
    expect(getRun(result)).toEqual(["liveness-violation", [0], 0, 3, 2]);
  });

  it("takes only the steps of an action that change its subscript", async () => {
    const result = await checkFair(
      "VARIABLES x, y\nA == x' \\in {x, 1 - x} /\\ y' = 1 - y\nSpec == x = 0 /\\ y = 0 /\\ [][A]_<<x, y>> /\\ WF_x(A)\nProp == []<>(x = 1)",
    );
    expect(getRun(result)).toEqual(["success", undefined, undefined, 9, 4]);
  });

  it("evaluates a fair call to arguments that Next never splits into beside one it does", async () => {
    const result = await checkFair(
      "VARIABLE x\nA(i) == x' = i\nNext == \\E i \\in {1, 2} : A(i)\nSpec == x = 0 /\\ [][Next]_x /\\ WF_x(A(1)) /\\ WF_x(A(3))\nProp == []<>(x = 3)",
    );
    expect(getRun(result)).toEqual(["success", undefined, undefined, 7, 3]);
  });

  it("reads the level of the state that takes the step, as TLC does", async () => {
    const result = await checkFair(
      "VARIABLE x\nA == TLCGet(\"level\") < 3 /\\ x' = x + 1\nB == x = 2 /\\ x' = 0\nNext == A \\/ B\nSpec == x = 0 /\\ [][Next]_x /\\ WF_x(A)\nProp == []<>(x = 0)",
    );
    expect(getRun(result)).toEqual(["liveness-violation", [0, 1, 2], 2, 4, 3]);
  });

  it("takes the steps of a fair action that asserts, which Next evaluates first", async () => {
    const result = await checkFair(
      "VARIABLE x\nA == x < 3 /\\ x' = x + 1 /\\ Assert(x' # 0, \"A to zero\")\nB == x' = 0\nNext == A \\/ B\nSpec == x = 0 /\\ [][Next]_x /\\ WF_x(A)\nProp == <>(x = 3)",
    );
    expect(getRun(result)).toEqual(["liveness-violation", [0, 1], 0, 8, 4]);
  });

  it("evaluates ENABLED on a fair action whose witness Next stops at once every variable is assigned, as Tool#enabled tries each", async () => {
    const result = await checkFair(
      'VARIABLE x\nA == x\' = x /\\ \\E i \\in {1, 2} : Assert(i < 2, "two")\nSpec == x = 0 /\\ [][A]_x /\\ WF_x(A)\nProp == []<>(x = 0)',
    );
    expect([
      result.failure?.message,
      result.failure?.exitCode,
      result.generatedStates,
      result.distinctStates,
    ]).toEqual([
      'The first argument of Assert evaluated to FALSE; the second argument was:\n"two"',
      14,
      2,
      1,
    ]);
  });

  it("evaluates ENABLED on a fair action whose subscript fails, where TLC reports the subscript's error", async () => {
    const result = await checkFair(
      'VARIABLE x\nA == x < 2 /\\ x\' = x + 1\nProp == <>(x = 2)\nSpec == x = 0 /\\ [][A]_x /\\ WF_(x + "a")(A)',
    );
    expect([
      result.failure?.exitCode,
      result.failure?.liveCallStack?.flatMap((expression, index, stack) => {
        const range = expression.location.range;
        return range && expression !== stack[index - 1]
          ? [`${range.start.line}.${range.start.column}-${range.end.line}.${range.end.column}`]
          : [];
      }),
      result.generatedStates,
      result.distinctStates,
    ]).toEqual([255, ["6.42-6.42", "4.6-4.24", "4.6-4.10", "4.15-4.24", "6.33-6.39"], 2, 2]);
  });

  it("evaluates a strongly fair action on the steps of a state where it is disabled, as TLC's checkAction does, so its failing subscript stops the check", async () => {
    const result = await checkFair(
      "VARIABLES q, r\nvars == <<q, r>>\nA == q > 0 /\\ q' = 0 /\\ UNCHANGED r\nB == r' = [r EXCEPT !.a = {}] /\\ UNCHANGED q\nSpec == q = 0 /\\ r = [a |-> 0] /\\ [][A \\/ B]_vars /\\ SF_vars(A)\nProp == <>[](q = 0)",
    );
    expect([
      result.failure?.exitCode,
      result.failure?.message,
      result.generatedStates,
      result.distinctStates,
    ]).toEqual([
      255,
      `${getUnexpectedException("java.lang.RuntimeException")}Attempted to check equality of integer 0 with non-integer:\n{}`,
      2,
      2,
    ]);
  });

  it('replays a state whose fair action fails with its successors one level past it, as TLC does, so a constraint on TLCGet("level") leaves them out', async () => {
    const result = await checkFair(
      'VARIABLES t\nA == t\' = <<TRUE, FALSE>>\nSpec == t = <<0, FALSE>> /\\ [][A]_t /\\ WF_t(A)\nProp == <>(t = t)\nConstr == TLCGet("level") < 2',
      "SPECIFICATION Spec\nPROPERTY Prop\nCONSTRAINT Constr",
    );
    expect([
      result.failure?.exitCode,
      result.failure?.message,
      result.generatedStates,
      result.distinctStates,
      result.queuedStates,
    ]).toEqual([
      255,
      `${getUnexpectedException("java.lang.RuntimeException")}Attempted to check equality of integer 0 with non-integer:\nTRUE`,
      2,
      1,
      0,
    ]);
  });

  it('rebuilds each state of a lasso at its position in the behavior, as TLC does, so it fails on a step back that TLCGet("level") allows only at the state\'s lower depth', async () => {
    const traces: string[][] = [];
    const error = await check({
      source:
        "---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLE x\nInit == x = 0\nA == x < 2 /\\ x' = x + 1\nB == TLCGet(\"level\") < 3 /\\ x = 2 /\\ x' = 0\nC == x = 0 /\\ x' = 2\nNext == A \\/ B \\/ C\nSpec == Init /\\ [][Next]_x /\\ WF_x(Next)\nProp == <>[](x # 1)\n====",
      config: "SPECIFICATION Spec\nPROPERTY Prop",
      onProgress: (progress) => {
        if (progress.kind !== "violation") return;
        traces.push(progress.violation.trace.map((step) => formatValue(step.state.x)));
      },
    }).catch((innerError: unknown) => innerError);
    expect([error instanceof TlaError && [error.message, getErrorExitCode(error)], traces]).toEqual(
      [
        [`${UNEXPECTED_EVAL_EXCEPTION}Failed to recover the next state from its fingerprint.`, 1],
        [["0", "1", "2"]],
      ],
    );
  });

  it("prints what each step it rebuilds prints before it fails to rebuild a lasso's prefix, as TLC's LiveWorker#printTrace does", async () => {
    const printed: string[] = [];
    let isLivenessStarted = false;
    const error = await check({
      source: [
        "---- MODULE Lv ----",
        "EXTENDS Integers, Sequences, TLC",
        "VARIABLES x, y, n",
        "vars == <<x, y, n>>",
        'Op(p) == (y\' = p % 3) /\\ PrintT(<<"op", p>>)',
        "Init == x = 0 /\\ y = 0 /\\ n = 0 /\\ TLCSet(1, 0)",
        "A0 == x < 3 /\\ x' = x + 1 /\\ Op((IF TLCSet(1, TLCGet(1) + 1) THEN TLCGet(1) % 3 ELSE 0)) /\\ n' = n",
        "A1 == n = 0 /\\ n' = 1 /\\ UNCHANGED <<x, y>>",
        "Next == A0 \\/ A1",
        "Spec == Init /\\ [][Next]_vars /\\ WF_vars(A0)",
        "Prop == []<>(n = 1)",
        "====",
      ].join("\n"),
      config: "SPECIFICATION Spec\nPROPERTY Prop\nCHECK_DEADLOCK FALSE",
      onPrint: (text) => {
        if (isLivenessStarted) printed.push(text);
      },
      onProgress: (progress) => {
        if (progress.kind === "liveness-started") isLivenessStarted = true;
      },
    }).catch((innerError: unknown) => innerError);
    expect([
      error instanceof TlaError && [error.message, getErrorExitCode(error)],
      printed,
    ]).toEqual([
      [`${UNEXPECTED_EVAL_EXCEPTION}Failed to recover the next state from its fingerprint.`, 1],
      ['<<"op", 1>>', '<<"op", 2>>'],
    ]);
  });

  it("prints the lasso and then fails on an error in the step back, as TLC's LiveWorker#printTrace does", async () => {
    const traces: string[][] = [];
    const error = await check({
      source:
        "---- MODULE M ----\nEXTENDS Naturals\nVARIABLES x, y\nvars == <<x, y>>\nInit == x = 0 /\\ y = 0\nA == x = 0 /\\ x' = 1 /\\ y' = Init\nE == x = 0 /\\ y = 0 /\\ x' = 2 /\\ y' = 1\nB == x = 1 /\\ x' = 2 /\\ y' = y\nF == x = 2 /\\ y = 1 /\\ x' = 0 /\\ y' = 0\nNext == A \\/ E \\/ B \\/ F\nSpec == Init /\\ [][Next]_vars /\\ WF_vars(Next)\nNever == []<>(x = 5)\nView == x\n====",
      config: "SPECIFICATION Spec\nPROPERTY Never\nVIEW View",
      onProgress: (progress) => {
        if (progress.kind !== "violation") return;
        traces.push(progress.violation.trace.map((step) => formatValue(step.state.y)));
      },
    }).catch((innerError: unknown) => innerError);
    expect([error instanceof TlaError && [error.message, getErrorExitCode(error)], traces]).toEqual(
      [
        [
          `${getUnexpectedException("java.lang.RuntimeException")}Attempted to compare equality of boolean TRUE with non-boolean:\n1`,
          1,
        ],
        [["0", "TRUE", "TRUE"]],
      ],
    );
  });

  it('checks a state that a new tableau node reaches after its expansion at the level of that step, as TLC does, so SF of an action that TLCGet("level") disables there allows a cycle', async () => {
    const result = await checkFair(
      [
        "VARIABLES w, q",
        "vars == <<w, q>>",
        'Init == w = "a" /\\ q = 1',
        'A0 == w = "b" /\\ w\' = "c" /\\ UNCHANGED q',
        'A1 == w\' = (IF w = "a" THEN "b" ELSE "a") /\\ UNCHANGED q',
        "A2 == q < 2 /\\ q' = q + 1 /\\ UNCHANGED w",
        'A3 == TLCGet("level") < 3 /\\ q\' = 1 /\\ UNCHANGED w',
        "A4 == UNCHANGED vars",
        "Next == A0 \\/ A1 \\/ A2 \\/ A3 \\/ A4",
        "Spec == Init /\\ [][Next]_vars /\\ WF_vars(A0) /\\ WF_vars(A1) /\\ WF_vars(A2) /\\ SF_vars(A3)",
        'Prop == [](w # "z" => <>(q < 2))',
      ].join("\n"),
      "SPECIFICATION Spec\nPROPERTY Prop\nCHECK_DEADLOCK FALSE",
    );
    expect([
      result.status,
      result.violation?.trace.map(
        (step) => `${formatValue(step.state.w)} ${formatValue(step.state.q)}`,
      ),
      result.violation?.loopStart,
      result.generatedStates,
      result.distinctStates,
    ]).toEqual([
      "liveness-violation",
      ['"a" 1', '"b" 1', '"b" 2', '"c" 2', '"a" 2', '"b" 2'],
      3,
      21,
      6,
    ]);
  });

  it.each([
    ["SYMMETRY Perms", 5, 2],
    ["VIEW OnlyZ", 5, 2],
  ])(
    "evaluates a fair action on the steps of states that %s merges",
    async (setting, generated, distinct) => {
      const result = await checkFair(
        "CONSTANT S\nVARIABLES y, z\nA == z = 0 /\\ z' = 1 /\\ y' = y\nB == z = 0 /\\ z' = 1 /\\ y' = CHOOSE o \\in S : o # y\nC == z = 1 /\\ z' = 0 /\\ y' = y\nNext == A \\/ B \\/ C\nSpec == y \\in S /\\ z = 0 /\\ [][Next]_<<y, z>> /\\ SF_z(A) /\\ WF_z(C)\nProp == []<><<A>>_<<y, z>>\nPerms == Permutations(S)\nOnlyZ == z",
        `CONSTANT S = {a, b}\n${setting}\nSPECIFICATION Spec\nPROPERTY Prop`,
      );
      expect(getRun(result)).toEqual(["success", undefined, undefined, generated, distinct]);
    },
  );

  it("evaluates ENABLED again where an invariant stops Next before the fair action, as TLC does", async () => {
    const result = await checkFair(
      "VARIABLE x\nA == x' = x + 1 /\\ Assert(x > 0, \"A at zero\")\nB == x' = x + 10\nNext == B \\/ A\nSpec == x = 0 /\\ [][Next]_x /\\ WF_x(A)\nProp == []<>(x = 0)\nInv == x < 10",
      "SPECIFICATION Spec\nPROPERTY Prop\nINVARIANT Inv",
    );
    expect([
      ...getRun(result),
      result.liveCallStack?.flatMap((expression, index, stack) => {
        const range = expression.location.range;
        return range && expression !== stack[index - 1]
          ? [`${range.start.line}.${range.start.column}-${range.end.line}.${range.end.column}`]
          : [];
      }),
    ]).toEqual([
      "invariant-violation",
      [0, 10],
      undefined,
      2,
      2,
      ["7.37-7.37", "4.6-4.45", "4.6-4.15", "4.20-4.45"],
    ]);
  });

  it.each([
    ["A1", "a step another action took", "A1 \\/ A2"],
    ["Next", "a step it took past a disjunct", "IF TRUE THEN A1 \\/ A2 ELSE FALSE"],
  ])(
    "evaluates the fair action %s on %s and fails where TLC's comparison does",
    async (fair, _step, next) => {
      const result = await checkFair(
        `VARIABLES n, b\nvars == <<n, b>>\nA1 == n < 2 /\\ n' = n + 1 /\\ UNCHANGED b\nA2 == n < 2 /\\ n' = n + 1 /\\ b' = <<0, 0>>\nNext == ${next}\nSpec == n = 0 /\\ b = <<0, "a">> /\\ [][Next]_vars /\\ WF_vars(${fair})\nProp == <>(n = 2)`,
      );
      expect([
        result.failure?.message,
        result.failure?.exitCode,
        result.generatedStates,
        result.distinctStates,
      ]).toEqual([
        'TLC threw an unexpected exception.\nThis was probably caused by an error in the spec or model.\nSee the User Output or TLC Console for clues to what happened.\nThe exception was a java.lang.RuntimeException\n: Attempted to check equality of string "a" with non-string:\n0',
        255,
        3,
        3,
      ]);
    },
  );

  it.each([
    [
      "a step past its leading disjunct",
      "A == (x' = 1 \\/ x' = \"a\") /\\ n = 0 /\\ n' = 1",
      "A",
      'string "a" with non-string:\n1',
      3,
    ],
    [
      "a step past its leading \\E",
      "A == (\\E v \\in {1, 2} : x' = IF v = 1 THEN 1 ELSE \"a\") /\\ n = 0 /\\ n' = 1",
      "A",
      'string "a" with non-string:\n1',
      3,
    ],
    [
      "its only step past a disjunct that assigned first",
      "A == ((x' = \"a\" /\\ n = 5) \\/ x' = 1) /\\ n = 0 /\\ n' = 1",
      "A",
      'integer 1 with non-integer:\n"a"',
      2,
    ],
    [
      "a step its second disjunct took",
      "A1 == n = 0 /\\ n' = 1 /\\ x' = 1\nA2 == n = 0 /\\ n' = 1 /\\ x' = \"a\"\nA == A1 \\/ A2",
      "A1 \\/ A2",
      'string "a" with non-string:\n1',
      3,
    ],
  ])(
    "evaluates the fair action on %s and fails where TLC's comparison does",
    async (_step, action, next, comparison, states) => {
      const result = await checkFair(
        `VARIABLES x, n\nvars == <<x, n>>\n${action}\nB == n = 1 /\\ UNCHANGED vars\nNext == ${next} \\/ B\nSpec == x = 0 /\\ n = 0 /\\ [][Next]_vars /\\ WF_n(A)\nProp == <>(n = 1)`,
      );
      expect([
        result.failure?.message,
        result.failure?.exitCode,
        result.generatedStates,
        result.distinctStates,
      ]).toEqual([
        `TLC threw an unexpected exception.\nThis was probably caused by an error in the spec or model.\nSee the User Output or TLC Console for clues to what happened.\nThe exception was a java.lang.RuntimeException\n: Attempted to check equality of ${comparison}`,
        255,
        states,
        states,
      ]);
    },
  );

  it("tests a step its second membership action took against the first one's set, as TLC does", async () => {
    const result = await checkFair(
      `CONSTANT M\nVARIABLE v\nA1 == v' \\in IF v = M THEN {1} ELSE {}\nA2 == v' \\in IF v = M THEN {"a"} ELSE {}\nB == v # M /\\ UNCHANGED v\nSpec == v = M /\\ [][A1 \\/ A2 \\/ B]_v /\\ WF_v(A1 \\/ A2)\nProp == <>(v # M)`,
      "CONSTANT M = M\nSPECIFICATION Spec\nPROPERTY Prop",
    );
    expect([
      result.failure !== undefined,
      result.failure?.exitCode,
      result.generatedStates,
      result.distinctStates,
    ]).toEqual([true, 255, 3, 3]);
  });

  it.each([
    ["one word", 4],
    ["two words", 40],
  ])("finds a fair ring of steps whose actions take %s", async (_words, size) => {
    const source = `---- MODULE Ring ----
EXTENDS Naturals
VARIABLE place
Move(from) == place = from /\\ place' = (from + 1) % ${size}
Back == place > 0 /\\ place' = place - 1
Next == Back \\/ \\E from \\in 0..${size - 1} : Move(from)
Closed == place = 0 /\\ [][Next]_place /\\ \\A from \\in 1..${size - 1} : []<><<Move(from)>>_place
Open == place = 0 /\\ [][Next]_place /\\ \\A from \\in 1..${size - 2} : []<><<Move(from)>>_place
Returns == []<>(place = 0)
====`;
    const [closed, open] = await Promise.all(
      ["Closed", "Open"].map((name) =>
        check({ source, config: `SPECIFICATION ${name}\nPROPERTY Returns` }),
      ),
    );
    expect([closed.status, closed.distinctStates]).toEqual(["success", size]);
    expect([open.status, open.distinctStates]).toEqual(["liveness-violation", size]);
  });
});
