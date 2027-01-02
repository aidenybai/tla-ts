import { Session } from "node:inspector/promises";
import { describe, expect, it } from "vite-plus/test";
import { formatValue } from "../../src";
import type { Clock, OutputLine } from "../../src/check";
import { printSimulation } from "../../src/cli/tlc-output";
import { simulate, type SimulationStatistics } from "../../src/simulate";
import { formatMessage, MESSAGE_LEVEL } from "../../src/tlc/messages";
import { loadOverriddenModule } from "./override-harness";

const SAFETY_CONFIG = "INIT Init\nNEXT Next\nINVARIANT Inv";

const getPrintedRecords = (body: string, config: string) => {
  const printed: string[][] = [];
  simulate({
    source: `---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLES p, q\nId(a, c) == a\n${body}\n====`,
    config,
    seed: 4n,
    traceDepth: 5,
    traceCount: 1n,
    aril: 0n,
    isGenerating: false,
    scheduler: "random",
    onSimulation: (output) => {
      if (output.kind === "behavior") {
        printed.push(output.printedStates.map((state) => state.split("/\\ q = ")[1].trimEnd()));
      }
    },
    onProgress: (progress) => {
      if (progress.kind === "violation") {
        printed.push(progress.violation.trace.map((step) => formatValue(step.state.q)));
      }
    },
  });
  return printed;
};

it("keeps the level of a state that repeats its predecessor once an invariant reads Trace, as TLC does", () => {
  const prints: string[] = [];
  simulate({
    source:
      "---- MODULE M ----\nEXTENDS Naturals, Sequences, TLC, TLCExt\nVARIABLE x\nInit == x = 0\nNext == x' \\in x..x + 2 /\\ PrintT(<<TLCGet(\"level\"), x, x'>>)\nInv == Len(Trace) > 0\n====",
    config: SAFETY_CONFIG,
    seed: 0n,
    traceDepth: 3,
    traceCount: 1n,
    aril: 0n,
    isGenerating: false,
    scheduler: "random",
    onSimulation: () => {},
    onPrint: (text) => prints.push(text),
  });
  expect(prints).toEqual([
    "<<1, 0, 0>>",
    "<<1, 0, 1>>",
    "<<1, 0, 2>>",
    "<<2, 0, 0>>",
    "<<2, 0, 1>>",
    "<<2, 0, 2>>",
    "<<3, 0, 0>>",
    "<<3, 0, 1>>",
    "<<3, 0, 2>>",
  ]);
});

// Deviation from TLC: it throws a NullPointerException in TLCExt#getTrace.
it("reads Trace in the initial predicate as the state itself, unlike TLC", () => {
  const prints: string[] = [];
  simulate({
    source:
      "---- MODULE M ----\nEXTENDS Naturals, Sequences, TLC, TLCExt\nVARIABLE x\nInit == x \\in {4, 5} /\\ PrintT(<<Len(Trace), Trace[1].x>>)\nNext == x' = x + 1\nInv == TRUE\n====",
    config: SAFETY_CONFIG,
    seed: 0n,
    traceDepth: 2,
    traceCount: 1n,
    aril: 0n,
    isGenerating: false,
    scheduler: "random",
    onSimulation: () => {},
    onPrint: (text) => prints.push(text),
  });
  expect(prints).toEqual(["<<1, 4>>", "<<1, 5>>"]);
});

it("sorts the records of the initial states, which TLC's simulator normalizes", () => {
  const body =
    "R == [b |-> 1, a |-> 2]\nInit == p = 0 /\\ q = [b |-> 0, a |-> 0]\nNext == p' = p + 1 /\\ q' = IF p = 0 THEN R ELSE [b |-> 5, a |-> 6]\nInv == p < 2";
  expect(getPrintedRecords(body, SAFETY_CONFIG)).toEqual([
    ["[a |-> 0, b |-> 0]", "[a |-> 2, b |-> 1]", "[b |-> 5, a |-> 6]"],
  ]);
});

it("leaves the record that keys a function of one initial state as written, which TLC's FcnRcdValue#deepNormalize doesn't sort", () => {
  const body =
    "Init == p = 0 /\\ q = ([q |-> 0, p |-> 0] :> 1)\nNext == p' = p + 1 /\\ UNCHANGED q\nInv == p < 2";
  expect(getPrintedRecords(body, SAFETY_CONFIG)).toEqual([
    ["([q |-> 0, p |-> 0] :> 1)", "([p |-> 0, q |-> 0] :> 1)", "([p |-> 0, q |-> 0] :> 1)"],
  ]);
});

it("searches the DOMAIN of a record in an initial state as a sorted set, which TLC's simulator normalizes", () => {
  const messages: string[] = [];
  simulate({
    source:
      '---- MODULE M ----\nVARIABLE y\nInit == y = [q |-> 0, kind |-> "tok"]\nNext == y\' = [e \\in DOMAIN y \\cup {y} |-> 1]\n====',
    config: "INIT Init\nNEXT Next",
    seed: 4n,
    traceDepth: 5,
    traceCount: 1n,
    aril: 0n,
    isGenerating: false,
    scheduler: "random",
    onSimulation: (output) => {
      if (output.kind === "message" && output.level === MESSAGE_LEVEL.error)
        messages.push(output.message);
    },
  });
  expect(messages[0]).toContain(
    'Attempted to compare record:\n[q |-> 0, kind |-> "tok"]\nwith non-record\n"kind"',
  );
});

it("reports the aril in the summary of an initial state that fails, where TLC's Simulator still has 0", () => {
  const arils: bigint[] = [];
  simulate({
    source: "---- MODULE M ----\nVARIABLE x\nInit == x = 0 /\\ x \\in 1\nNext == x' = x\n====",
    config: "INIT Init\nNEXT Next",
    seed: 1n,
    traceDepth: 5,
    traceCount: 1n,
    aril: 3n,
    isGenerating: false,
    scheduler: "random",
    onSimulation: (output) => {
      if (output.kind === "summary") arils.push(output.statistics.aril);
    },
  });
  expect(arils).toEqual([3n]);
});

it.each(["[a : {0}, b : {1}]", '[{"a", "b"} -> {1}]'])(
  "sorts a record an invariant checks against %s, which TLC's member sorts in place",
  (set) => {
    const messages: string[] = [];
    simulate({
      source: `---- MODULE M ----\nVARIABLE q\nId(a, c) == a\nInit == q = [b |-> 1, a |-> 2]\nNext == UNCHANGED q\nInv == q \\in ${set}\n====`,
      config: SAFETY_CONFIG,
      seed: 4n,
      traceDepth: 5,
      traceCount: 1n,
      aril: 0n,
      isGenerating: false,
      scheduler: "random",
      onSimulation: (output) => {
        if (output.kind === "message" && output.level === MESSAGE_LEVEL.error)
          messages.push(output.message);
      },
    });
    expect(messages).toEqual([
      "Invariant Inv is violated by the initial state:\nq = [a |-> 2, b |-> 1]\n",
    ]);
  },
);

it('reports a violation in the step that sets TLCSet("exit"), which TLC\'s simulator drops', () => {
  const body =
    'Init == p = 0 /\\ q = 0\nNext == TLCSet("exit", TLCGet("level") > 3) /\\ p\' = p + 1 /\\ q\' = p + 1\nInv == q < 4';
  expect(getPrintedRecords(body, SAFETY_CONFIG)).toEqual([["0", "1", "2", "3", "4"]]);
});

it("sorts the records that TLC compares with the previous state as it drops stuttering steps", () => {
  const body =
    "Init == p = 0 /\\ q = [b |-> 0, a |-> 0]\nNext == p' = p /\\ q' = [b |-> q.b + 1, a |-> 6]\nInv == q.b < 2";
  expect(getPrintedRecords(body, SAFETY_CONFIG)).toEqual([
    ["[a |-> 0, b |-> 0]", "[a |-> 6, b |-> 1]", "[a |-> 6, b |-> 2]"],
  ]);
});

it("keeps a step whose values TLC fails to compare as it drops stuttering steps, where TLC hangs", () => {
  const body =
    'Init == p = 0 /\\ q = 0\nNext == p\' = p /\\ q\' = [b |-> TLCGet("level"), a |-> 2]\nInv == TLCGet("level") < 3';
  expect(getPrintedRecords(body, SAFETY_CONFIG)).toEqual([
    ["0", "[a |-> 2, b |-> 1]", "[a |-> 2, b |-> 2]"],
  ]);
});

it.each([
  [
    "{n \\in Nat : n > 1}",
    "{n \\in Nat : <expression line 6, col 107 to line 6, col 111 of module M> }",
  ],
  [
    "[n \\in Nat |-> n]",
    "[n \\in Nat |-> <expression line 6, col 109 to line 6, col 109 of module M>]",
  ],
])(
  "drops a stuttering step that keeps %s, which TLC fails to compare with itself and hangs on",
  (value, printed) => {
    const body = `Init == p = 0 /\\ q = 0\nNext == IF TLCGet("level") = 2 THEN UNCHANGED <<p, q>> ELSE p' = p + 1 /\\ q' = IF p = 0 THEN ${value} ELSE q\nInv == p < 2`;
    expect(getPrintedRecords(body, SAFETY_CONFIG)).toEqual([["0", printed, printed]]);
  },
);

it("reports the violation of a successor TLC fails to compare with the current state, where TLC reports that failure", () => {
  const body =
    'Init == p = 0 /\\ q = 0\nNext == p\' = 1 /\\ q\' = IF p = 0 THEN 0 ELSE "a"\nInv == TLCGet("level") < 3';
  expect(getPrintedRecords(body, SAFETY_CONFIG)).toEqual([["0", "0", '"a"']]);
});

it("sorts the records of a behavior TLC checks for liveness, as it fingerprints each state", () => {
  const body =
    "Init == p = 0 /\\ q = [b |-> 0, a |-> 0]\nNext == p < 2 /\\ p' = p + 1 /\\ q' = [b |-> 5, a |-> p]\nSpec == Init /\\ [][Next]_<<p, q>>\nLive == <>(q.a = 7)";
  expect(
    getPrintedRecords(body, "SPECIFICATION Spec\nPROPERTY Live\nCHECK_DEADLOCK FALSE"),
  ).toEqual([["[a |-> 0, b |-> 0]", "[a |-> 0, b |-> 5]", "[a |-> 1, b |-> 5]"]]);
});

it("reports a behavior that stutters at its initial state, which TLC's LiveCheck1 misses", () => {
  const violations: { states: string[]; loopStart: number | undefined }[] = [];
  const status = simulate({
    source:
      "---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nNext == x < 2 /\\ x' = x + 1\nSpec == Init /\\ [][Next]_x\nProp == (x = 0) ~> (x = 1)\n====",
    config: "SPECIFICATION Spec\nPROPERTY Prop\nCHECK_DEADLOCK FALSE",
    seed: 4n,
    traceDepth: 3,
    traceCount: 1n,
    aril: 0n,
    isGenerating: false,
    scheduler: "random",
    onSimulation: () => {},
    onProgress: (progress) => {
      if (progress.kind !== "violation") return;
      violations.push({
        states: progress.violation.trace.map((step) => formatValue(step.state.x)),
        loopStart: progress.violation.loopStart,
      });
    },
  });
  expect([status, violations]).toEqual([13, [{ states: ["0"], loopStart: 0 }]]);
});

it.each([
  [
    "an invariant that a later initial state violates",
    "INVARIANT Inv",
    12,
    2107,
    "Invariant Inv is violated by the initial state:\nx = 1\n",
  ],
  [
    "that the constraints keep no initial state",
    "CONSTRAINT Constraint",
    255,
    2256,
    "There is no state satisfying the initial state predicate and the state-constraint(s).",
  ],
])(
  "reports %s before an implied initial predicate, which TLC's simulator never checks",
  (_title, config, status, code, message) => {
    const messages: [number, string][] = [];
    const result = simulate({
      source:
        "---- MODULE M ----\nVARIABLE x\nInit == x \\in {0, 1}\nNext == x' = x\nInv == x = 0\nConstraint == x = 2\nProp == x = 1\n====",
      config: `INIT Init\nNEXT Next\nPROPERTY Prop\n${config}`,
      seed: 4n,
      traceDepth: 2,
      traceCount: 1n,
      aril: 0n,
      isGenerating: false,
      scheduler: "random",
      onSimulation: (output) => {
        if (output.kind === "message" && output.level === MESSAGE_LEVEL.error) {
          messages.push([output.code, output.message]);
        }
      },
    });
    expect([result, messages]).toEqual([status, [[code, message]]]);
  },
);

it("reports an implied initial predicate that an initial state violates, which TLC's simulator never checks", () => {
  const messages: [number, string][] = [];
  const result = simulate({
    source:
      "---- MODULE M ----\nVARIABLE x\nInit == x \\in {0, 1}\nNext == x' = x\nProp == x = 1\n====",
    config: "INIT Init\nNEXT Next\nPROPERTY Prop",
    seed: 4n,
    traceDepth: 2,
    traceCount: 1n,
    aril: 0n,
    isGenerating: false,
    scheduler: "random",
    onSimulation: (output) => {
      if (output.kind === "message" && output.level === MESSAGE_LEVEL.error) {
        messages.push([output.code, output.message]);
      }
    },
  });
  expect([result, messages]).toEqual([
    13,
    [[2108, "Property Prop is violated by the initial state:\nx = 0\n"]],
  ]);
});

it("counts an incomplete initial state before a later one fails, as TLC's simulator does", () => {
  const counts: number[][] = [];
  simulate({
    source:
      "---- MODULE M ----\nEXTENDS Naturals\nVARIABLES x, y\nInit == x = 1 \\/ (x = 2 /\\ y = [i \\in {1, 2} |-> i][0])\nNext == UNCHANGED <<x, y>>\n====",
    config: "INIT Init\nNEXT Next",
    seed: 4n,
    traceDepth: 5,
    traceCount: 1n,
    aril: 0n,
    isGenerating: false,
    scheduler: "random",
    coverage: 1,
    onSimulation: (output) => {
      if (output.kind !== "coverage") return;
      const init = output.coverage.relations[0];
      counts.push([init.distinct, init.generated]);
    },
  });
  expect(counts).toEqual([[1, 1]]);
});

it("counts no coverage for an implied initial predicate, which TLC's simulator never checks", () => {
  const reports: string[][][] = [];
  simulate({
    source:
      "---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x \\in 1..3\nNext == x' = IF x < 3 THEN x + 1 ELSE 1\nSpec == Init /\\ [][Next]_x\nProp == x \\in 1..3 /\\ [][x' # x]_x\n====",
    config: "SPECIFICATION Spec\nPROPERTY Prop\nCHECK_DEADLOCK FALSE",
    seed: 4n,
    traceDepth: 5,
    traceCount: 4n,
    aril: 0n,
    isGenerating: false,
    scheduler: "random",
    coverage: 1,
    onSimulation: (output) => {
      if (output.kind !== "coverage") return;
      reports.push(
        output.coverage.relations
          .filter((relation) => relation.label.startsWith("Action "))
          .map((relation) => [
            relation.label,
            ...relation.expressions.map(
              (expression) =>
                `${"|".repeat(expression.depth)}${expression.location}: ${expression.count}`,
            ),
          ]),
      );
    },
  });
  expect(reports.at(-1)).toEqual([
    ["Action line 7, col 9 to line 7, col 18 of module M"],
    [
      "Action line 7, col 25 to line 7, col 34 of module M",
      "line 7, col 25 to line 7, col 34 of module M: 20",
    ],
  ]);
});

it("checks a behavior against one solution after another up to the first it violates, as TLC's LiveCheck1 does", () => {
  const printed: string[] = [];
  const status = simulate({
    source:
      '---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLE x\nInit == x = 0\nA == PrintT(<<"a", x>>) /\\ x < 1 /\\ x\' = x + 1\nSpec == Init /\\ [][A]_x /\\ WF_x(A)\nProp0 == <>(x = 2)\nProp1 == <>(x = 3)\n====',
    config: "SPECIFICATION Spec\nPROPERTY Prop0\nPROPERTY Prop1\nCHECK_DEADLOCK FALSE",
    seed: 4n,
    traceDepth: 3,
    traceCount: 1n,
    aril: 0n,
    isGenerating: false,
    scheduler: "random",
    onSimulation: () => {},
    onPrint: (text) => printed.push(text),
  });
  expect([status, printed]).toEqual([
    13,
    ['<<"a", 0>>', '<<"a", 1>>', '<<"a", 0>>', '<<"a", 0>>', '<<"a", 0>>', '<<"a", 1>>'],
  ]);
});

it("evaluates a state or step predicate once for all the solutions it checks a behavior against", async () => {
  const session = new Session();
  session.connect();
  await session.post("Profiler.enable");
  await session.post("Profiler.startPreciseCoverage", { callCount: true, detailed: false });
  const branches: number[] = [];
  const status = simulate({
    source:
      "---- MODULE Ring ----\nEXTENDS Naturals\nVARIABLES token, tick\nvars == <<token, tick>>\nPass(node) == token = node /\\ token' = (node % 5) + 1 /\\ UNCHANGED tick\nTick == tick < 9 /\\ tick' = tick + 1 /\\ UNCHANGED token\nNext == Tick \\/ \\E node \\in 1..5 : Pass(node)\nSpec == token = 1 /\\ tick = 0 /\\ [][Next]_vars /\\ \\A node \\in 1..5 : SF_vars(Pass(node))\nLive == \\A node \\in 1..5 : [](token = node => <>(tick = 9))\n====",
    config: "SPECIFICATION Spec\nPROPERTY Live\nCHECK_DEADLOCK FALSE",
    seed: 4n,
    traceDepth: 10,
    traceCount: 3n,
    aril: 0n,
    isGenerating: false,
    scheduler: "random",
    onSimulation: () => {},
    onProgress: (progress) => {
      if (progress.kind === "liveness-prepared") branches.push(progress.branches);
    },
  });
  const coverage = await session.post("Profiler.takePreciseCoverage");
  session.disconnect();
  const countCalls = (name: string) =>
    coverage.result
      .filter((script) => script.url.endsWith("/src/liveness.ts"))
      .flatMap((script) => script.functions)
      .filter((block) => block.functionName === name)
      .reduce((count, block) => count + block.ranges[0].count, 0);
  const [behaviors, states, nodes] = [3, 11, 5];
  expect([status, branches]).toEqual([0, [nodes]]);
  expect(countCalls("holdsAction")).toBe(behaviors * (states + (states - 1)) * nodes);
  expect(countCalls("holdsState")).toBeGreaterThan(0);
  expect(countCalls("holdsState")).toBeLessThanOrEqual(behaviors * states * (nodes * 3));
});

const getSimulatedLassos = (
  source: string,
  config: string,
  seed: bigint,
  traceDepth: number,
  traceCount: bigint,
) => {
  const lassos: [unknown[], number | undefined][] = [];
  let traces: number | undefined;
  simulate({
    source,
    config: `SPECIFICATION Spec\nCHECK_DEADLOCK FALSE\n${config}`,
    seed,
    traceDepth,
    traceCount,
    aril: 0n,
    isGenerating: false,
    scheduler: "random",
    onSimulation: (output) => {
      if (output.kind === "summary") traces = output.statistics.traces;
    },
    onProgress: (progress) => {
      if (progress.kind !== "violation") return;
      lassos.push([
        progress.violation.trace.map((step) => step.state.x),
        progress.violation.loopStart,
      ]);
    },
  });
  return [traces, lassos];
};

it("evaluates the predicates of a behavior afresh after behaviors that satisfy the properties", () => {
  const source =
    "---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nNext == x < 6 /\\ x' \\in {x + 1, x + 2}\nSpec == Init /\\ [][Next]_x /\\ WF_x(Next)\nProp0 == [](x = 1 => <>(x = 3))\nProp1 == <>(x \\in {3, 4})\n====";
  expect(getSimulatedLassos(source, "PROPERTY Prop0 Prop1", 4n, 8, 20n)).toEqual([
    13,
    [[[0, 1, 2, 4, 6], 4]],
  ]);
});

it("draws another RandomSubset for each solution it checks a behavior against, as TLC's OrderOfSolution does", () => {
  const source =
    "---- MODULE M ----\nEXTENDS Integers, Randomization\nVARIABLE x\nInit == x = 0\nNext == x < 6 /\\ x' = x + 1\nSpec == Init /\\ [][Next]_x /\\ WF_x(Next)\nQ == 1 \\in RandomSubset(1, 1..(2 + x))\nProp == ([](x = 1 => <>(Q /\\ x > 1))) /\\ ([](x = 2 => <>(Q /\\ x > 2))) /\\ <>[](x > 1 \\/ Q)\n====";
  const lassos = [[[0, 1, 2, 3, 4, 5, 6], 6]];
  expect(
    [1n, 2n, 6n, 9n].map((seed) => getSimulatedLassos(source, "PROPERTY Prop", seed, 8, 20n)),
  ).toEqual([
    [1, lassos],
    [1, lassos],
    [1, lassos],
    [2, lassos],
  ]);
});

it("draws on the generator of TLC's Simulator thread as it prints a behavior and checks the postcondition", () => {
  const aliases: unknown[] = [];
  const printed: string[] = [];
  const status = simulate({
    source:
      '---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLE x\nInit == x = 0\nNext == x\' = x + RandomElement(1..3)\nInv == x < 5\nAlias == [x |-> x, r |-> RandomElement(0..99)]\nPost == PrintT(<<"post", TLCGet("config").seed, RandomElement(0..99)>>)\n====',
    config: "INIT Init\nNEXT Next\nINVARIANT Inv\nALIAS Alias\nPOSTCONDITION Post",
    seed: 4n,
    traceDepth: 5,
    traceCount: 1n,
    aril: 0n,
    isGenerating: false,
    scheduler: "random",
    onSimulation: (output) => {
      if (output.kind === "behavior") aliases.push(...output.trace.map((step) => step.state.r));
    },
    onPrint: (text) => printed.push(text),
  });
  expect([status, aliases, printed]).toEqual([12, [73, 91, 91], ['<<"post", "4", 69>>']]);
});

it("rejects a constant postcondition after a violation, as TLC's Simulator does", () => {
  const getOutcome = (invariant: string) => {
    const messages: [number, string][] = [];
    const status = simulate({
      source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nNext == x' = x + 1\nInv == ${invariant}\nPost == TRUE\n====`,
      config: "INIT Init\nNEXT Next\nINVARIANT Inv\nPOSTCONDITION Post",
      seed: 4n,
      traceDepth: 5,
      traceCount: 1n,
      aril: 0n,
      isGenerating: false,
      scheduler: "random",
      onSimulation: (output) => {
        if (output.kind === "message" && output.level === MESSAGE_LEVEL.error) {
          messages.push([output.code, output.message]);
        }
      },
    });
    return [status, messages];
  };
  expect(() => getOutcome("x < 2")).toThrow("The post condition Post cannot be a constant.");
  expect(getOutcome("x # 0")).toEqual([
    255,
    [
      [2107, "Invariant Inv is violated by the initial state:\nx = 0\n"],
      [
        2102,
        "The post condition Post cannot be a constant.\nWhile working on the initial state:\nx = 0\n",
      ],
    ],
  ]);
});

const getCounterExample = (body: string, config: string) => {
  const printed: string[] = [];
  simulate({
    source: `---- MODULE M ----\nEXTENDS Naturals, TLC, TLCExt\nVARIABLE x\nPost == PrintT(<<CounterExample.state, {<<e[1][1], e[2].name, e[3][1]>> : e \\in CounterExample.action}>>)\nInit == x = 0\n${body}\n====`,
    config: `${config}\nPOSTCONDITION Post`,
    seed: 4n,
    traceDepth: 10,
    traceCount: 1n,
    aril: 0n,
    isGenerating: false,
    scheduler: "random",
    onSimulation: () => {},
    onPrint: (text) => printed.push(text),
  });
  return printed;
};

it("binds CounterExample to the alias of each state of a behavior that violates an invariant", () => {
  const body = "Alias == [a |-> x, n |-> x']\nNext == x' = x + 1\nInv == x < 2";
  expect(getCounterExample(body, "INIT Init\nNEXT Next\nINVARIANT Inv\nALIAS Alias")).toEqual([
    '<< { <<1, [a |-> 0, n |-> 1]>>,\n     <<2, [a |-> 1, n |-> 2]>>,\n     <<3, [a |-> 2, n |-> 2]>> },\n   {<<1, "Next", 2>>, <<2, "Next", 3>>} >>',
  ]);
});

it("binds CounterExample to the lasso of a behavior that violates a temporal property", () => {
  const property = "SPECIFICATION Spec\nPROPERTY Prop";
  expect([
    getCounterExample(
      "A == x < 2 /\\ x' = x + 1\nB == x = 2 /\\ x' = 0\nNext == A \\/ B\nSpec == Init /\\ [][Next]_x /\\ WF_x(Next)\nProp == <>(x = 5)",
      property,
    ),
    getCounterExample(
      "Alias == [a |-> x, n |-> x + 1]\nNext == x' = 1 - x\nSpec == Init /\\ [][Next]_x\nProp == <>(x = 5)",
      `${property}\nALIAS Alias`,
    ),
  ]).toEqual([
    [
      '<< {<<1, [x |-> 0]>>, <<2, [x |-> 1]>>, <<3, [x |-> 2]>>},\n   {<<1, "A", 2>>, <<2, "A", 3>>, <<3, "B", 1>>} >>',
    ],
    ['<<{<<1, [a |-> 0, n |-> 1]>>}, {<<1, "UnnamedAction", 1>>}>>'],
  ]);
});

const getAliasLasso = (body: string, config: string) => {
  const lassos: [unknown[], number | undefined][] = [];
  simulate({
    source: `---- MODULE M ----\nEXTENDS Integers\n${body}\n====`,
    config: `SPECIFICATION Spec\nPROPERTY Prop\nALIAS Alias\n${config}`,
    seed: 4n,
    traceDepth: 8,
    traceCount: 1n,
    aril: 0n,
    isGenerating: false,
    scheduler: "random",
    onSimulation: () => {},
    onProgress: (progress) => {
      if (progress.kind !== "violation") return;
      lassos.push([
        progress.violation.trace.map((step) => step.state),
        progress.violation.loopStart,
      ]);
    },
  });
  return lassos;
};

// Deviation from TLC: TLC throws 'Cannot invoke "tlc2.tool.TLCState.lookup(util.UniqueString)" because "s" is null'.
it("reads a primed variable in the ALIAS of a lasso as the successor's, unlike TLC", () => {
  expect(
    getAliasLasso(
      "VARIABLE x\nAlias == [x |-> x, p |-> x']\nInit == x = 0\nNext == x < 3 /\\ x' = x + 1\nSpec == Init /\\ [][Next]_x\nProp == <>(x = 4)",
      "CHECK_DEADLOCK FALSE",
    ),
  ).toEqual([
    [
      [
        { x: 0, p: 1 },
        { x: 1, p: 2 },
        { x: 2, p: 3 },
        { x: 3, p: 3 },
      ],
      3,
    ],
  ]);
});

// Deviation from TLC: TLC throws 'Cannot invoke "tlc2.value.IValue.fingerPrint(long)" because "minVals[i]" is null'.
it("prints the cycle of a lasso with an ALIAS that leaves out a variable, unlike TLC", () => {
  expect(
    getAliasLasso(
      "VARIABLES x, y\nAlias == [x |-> x]\nInit == x = 0 /\\ y = 0\nNext == y' = 1 - y /\\ x' = x\nSpec == Init /\\ [][Next]_<<x, y>> /\\ WF_<<x, y>>(Next)\nProp == <>(x = 1)",
      "",
    ),
  ).toEqual([[[{ x: 0 }, { x: 0 }], 0]]);
});

const getViewLassos = (values: string, property: string) => {
  const lassos: [unknown[][], number | undefined][] = [];
  simulate({
    source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLES n, k\nInit == n = 0 /\\ k = 0\nNext == k < 5 /\\ k' = k + 1 /\\ n' = ${values}[k + 1]\nSpec == Init /\\ [][Next]_<<n, k>>\nProp == ${property}\nView == n\n====`,
    config: "SPECIFICATION Spec\nPROPERTY Prop\nVIEW View\nCHECK_DEADLOCK FALSE",
    seed: 4n,
    traceDepth: 6,
    traceCount: 1n,
    aril: 0n,
    isGenerating: false,
    scheduler: "random",
    onSimulation: () => {},
    onProgress: (progress) => {
      if (progress.kind !== "violation") return;
      lassos.push([
        progress.violation.trace.map((step) => [step.state.n, step.state.k]),
        progress.violation.loopStart,
      ]);
    },
  });
  return lassos;
};

it("reports the lasso TLC's LiveCheck1 finds in a behavior that revisits a state", () => {
  expect(getViewLassos("<<1, 2, 3, 2, 4>>", "[]((n /= 9 => n /= 9) => [](n = 3))")).toEqual([
    [
      [
        [0, 0],
        [1, 1],
        [2, 2],
      ],
      2,
    ],
  ]);
});

// Deviation from TLC: TLC shows the first four states of the behavior, then a step from the fourth back to itself.
it("shows the states of the lasso it finds past a revisited state", () => {
  expect(getViewLassos("<<1, 0, 2, 3, 4>>", "<>[](n = 1)")).toEqual([
    [
      [
        [0, 0],
        [2, 3],
        [3, 4],
        [4, 5],
      ],
      3,
    ],
  ]);
});

// Deviation from TLC: TLC shows the first three states of the behavior, then a step from the third back to itself.
it("starts the lasso with the shortest path to its cycle in a behavior that revisits states, as TLC's BEGraph#getPath does", () => {
  const lassos: [unknown[], number | undefined][] = [];
  simulate({
    source:
      "---- MODULE M ----\nVARIABLE x\nInit == x = 0\nNext == \\/ x = 0 /\\ x' = 1\n        \\/ x = 1 /\\ x' \\in {0, 2}\n        \\/ x = 2 /\\ x' = 2\nSpec == Init /\\ [][Next]_x /\\ WF_x(Next)\nProp == []<>(x = 0)\n====",
    config: "SPECIFICATION Spec\nPROPERTY Prop",
    seed: 4n,
    traceDepth: 10,
    traceCount: 1n,
    aril: 0n,
    isGenerating: false,
    scheduler: "random",
    onSimulation: () => {},
    onProgress: (progress) => {
      if (progress.kind !== "violation") return;
      lassos.push([
        progress.violation.trace.map((step) => step.state.x),
        progress.violation.loopStart,
      ]);
    },
  });
  expect(lassos).toEqual([[[0, 1, 2], 2]]);
});

// Deviation from TLC: TLC prints "Back to state: <Step(2) …>", the behavior's step after the lasso's third state, which goes to n = 1.
it("names the step that closes the lasso it finds in a behavior that revisits a state", () => {
  const lassos: [unknown[], string | undefined][] = [];
  simulate({
    source:
      "---- MODULE M ----\nEXTENDS Integers\nVARIABLES n, k\nvals == <<1, 2, 1, 2, 0, 1>>\nInit == n = 0 /\\ k = 0\nStep(i) == k = i /\\ k' = k + 1 /\\ n' = vals[i + 1]\nNext == \\E i \\in 0..5 : Step(i)\nSpec == Init /\\ [][Next]_<<n, k>> /\\ WF_<<n, k>>(Next)\nProp == <>[](n # 0)\nView == n\n====",
    config: "SPECIFICATION Spec\nPROPERTY Prop\nVIEW View\nCHECK_DEADLOCK FALSE",
    seed: 4n,
    traceDepth: 8,
    traceCount: 1n,
    aril: 0n,
    isGenerating: false,
    scheduler: "random",
    onSimulation: () => {},
    onProgress: (progress) => {
      if (progress.kind !== "violation") return;
      lassos.push([
        progress.violation.trace.map((step) => step.state.n),
        progress.violation.loopLabel,
      ]);
    },
  });
  expect(lassos).toEqual([[[0, 1, 2], "Step(4) line 6, col 12 to line 6, col 50 of module M"]]);
});

// Deviation from TLC: TLC throws "ArrayIndexOutOfBoundsException: Index 7 out of bounds for length 7" as it looks up the behavior's eighth state.
it("names the step that closes a lasso as long as the behavior", () => {
  const lassos: [unknown[][], number | undefined, string | undefined][] = [];
  simulate({
    source:
      "---- MODULE M ----\nEXTENDS Integers\nVARIABLES x, y, k\nxs == <<1, 1, 2, 0, 0, 1>>\nys == <<0, 1, 1, 1, 0, 0>>\nInit == x = 1 /\\ y = 1 /\\ k = 0\nStep(i) == k = i /\\ k' = k + 1 /\\ x' = xs[i + 1] /\\ y' = ys[i + 1]\nNext == \\E i \\in 0..5 : Step(i)\nSpec == Init /\\ [][Next]_<<x, y, k>> /\\ WF_<<x, y, k>>(Next)\nProp == <>[][y' = 1 - y /\\ x' = x]_<<x, y>>\nView == <<x, y>>\n====",
    config: "SPECIFICATION Spec\nPROPERTY Prop\nVIEW View\nCHECK_DEADLOCK FALSE",
    seed: 4n,
    traceDepth: 7,
    traceCount: 1n,
    aril: 0n,
    isGenerating: false,
    scheduler: "random",
    onSimulation: () => {},
    onProgress: (progress) => {
      if (progress.kind !== "violation") return;
      lassos.push([
        progress.violation.trace.map((step) => [step.state.x, step.state.y]),
        progress.violation.loopStart,
        progress.violation.loopLabel,
      ]);
    },
  });
  expect(lassos).toEqual([
    [
      [
        [1, 1],
        [1, 0],
        [1, 1],
        [2, 1],
        [0, 1],
        [0, 0],
        [1, 0],
      ],
      0,
      "Step(1) line 7, col 12 to line 7, col 66 of module M",
    ],
  ]);
});

// Deviation from TLC: TLC's LiveCheck1 goes on from no node that a revisited state reaches, so it reports no violation.
it("finds a violation past a revisited state, which TLC's LiveCheck1 misses", () => {
  expect(getViewLassos("<<1, 0, 2, 3, 4>>", "[](n = 2 => [](n = 2))")).toEqual([
    [
      [
        [0, 0],
        [2, 3],
        [3, 4],
        [4, 5],
      ],
      3,
    ],
  ]);
});

it("reports each property it fails to evaluate on the lasso before the properties the lasso violates, as TLC's Liveness does", () => {
  const reported: string[] = [];
  simulate({
    source:
      '---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nNext == x\' = (x + 1) % 3\nSpec == Init /\\ [][Next]_x\nProp0 == <>(x = 5)\nProp1 == <>(x = "a")\n====',
    config: "SPECIFICATION Spec\nPROPERTY Prop0\nPROPERTY Prop1",
    seed: 4n,
    traceDepth: 5,
    traceCount: 2n,
    aril: 0n,
    isGenerating: false,
    scheduler: "random",
    onSimulation: (output) => {
      if (output.kind === "message" && output.level === MESSAGE_LEVEL.error)
        reported.push(output.message);
    },
    onProgress: (progress) => {
      if (progress.kind === "violation") reported.push(...(progress.violation.properties ?? []));
    },
  });
  expect(reported).toEqual([
    'TLC threw an unexpected exception.\nThis was probably caused by an error in the spec or model.\nSee the User Output or TLC Console for clues to what happened.\nThe exception was a java.lang.RuntimeException\n: Attempted to check equality of integer 0 with non-integer:\n"a"',
    "Prop0",
  ]);
});

it("sorts the set a filter reads in place each time Next runs, as TLC's SetEnumValue enumerator does", () => {
  const reported: string[] = [];
  simulate({
    source:
      "---- MODULE M ----\nVARIABLE m\nInit == m = {}\nNext == <<1, {s \\in m : TRUE}>> \\notin m /\\ m' = {<<1, 0>>}\n====",
    config: "INIT Init\nNEXT Next",
    seed: 4n,
    traceDepth: 3,
    traceCount: 1n,
    aril: 0n,
    isGenerating: false,
    scheduler: "random",
    onSimulation: (output) => {
      if (output.kind === "message" && output.level === MESSAGE_LEVEL.error)
        reported.push(output.message);
    },
    onProgress: () => {},
  });
  expect(reported[0]).toBe(
    "TLC threw an unexpected exception.\nThis was probably caused by an error in the spec or model.\nSee the User Output or TLC Console for clues to what happened.\nThe exception was a java.lang.RuntimeException\n: Attempted to compare the set {<<1, 0>>} with the value:\n0",
  );
});

it("draws another element when a constraint drops the successor it drew, as TLC's Tool#getNextStates checks the states its INextStateFunctor keeps", () => {
  const traces: string[][] = [];
  const status = simulate({
    source:
      "---- MODULE M ----\nEXTENDS Naturals\nVARIABLES x, n\nInit == x = 0 /\\ n = 0\nNext == n' = n + 1 /\\ x' \\in 1..6\nCon == x % 2 = 0\nInv == n < 5\n====",
    config: "INIT Init\nNEXT Next\nCONSTRAINT Con\nINVARIANT Inv",
    seed: 4n,
    traceDepth: 8,
    traceCount: 4n,
    aril: 0n,
    isGenerating: true,
    scheduler: "random",
    onSimulation: (output) => {
      if (output.kind === "behavior")
        traces.push(output.trace.map((step) => formatValue(step.state.x)));
    },
  });
  expect([status, traces]).toEqual([12, [["0", "4", "6", "6", "6", "5"]]]);
});

it.each([
  [
    "y' \\in [1..7 -> 1..10] /\\ PrintT(y')",
    ["<<3, 2, 2, 8, 9, 3, 4>>", "<<5, 10, 1, 3, 6, 1, 7>>", "<<7, 2, 8, 6, 9, 8, 7>>"],
  ],
  [
    "\\E q \\in [1..7 -> 1..10] : y' = q /\\ PrintT(q)",
    ["<<3, 2, 2, 8, 9, 3, 4>>", "<<5, 10, 1, 3, 6, 1, 7>>", "<<7, 2, 8, 6, 9, 8, 7>>"],
  ],
  [
    "\\E q \\in [a : 1..3000, b : 1..3000] : y' = q /\\ PrintT(q)",
    ["[a |-> 422, b |-> 2983]", "[a |-> 2770, b |-> 2913]", "[a |-> 1874, b |-> 1332]"],
  ],
  [
    "y' \\in (1..3000) \\X (1..3000) /\\ PrintT(y')",
    ["<<422, 2983>>", "<<2770, 2913>>", "<<1874, 1332>>"],
  ],
  [
    "y' \\in [{1, 2} -> {w \\in SUBSET {1} : PrintT(IF w = {} THEN 1 ELSE 2)}]",
    ["1", "1", "2", "1", "1", "2", "1", "1", "2"],
  ],
  ["\\E q \\in Nat, r \\in {PrintT(1)} : y' = q", []],
])(
  "sizes the set in %s and draws one element at a time in -generate, as TLC does",
  (next, expected) => {
    for (const coverage of [undefined, 1]) {
      const outputs: string[] = [];
      simulate({
        source: `---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLE y\nInit == y = 0\nNext == ${next}\n====`,
        config: "INIT Init\nNEXT Next",
        seed: 4n,
        traceDepth: 3,
        traceCount: 1n,
        aril: 0n,
        isGenerating: true,
        scheduler: "random",
        coverage,
        onPrint: (text) => outputs.push(text),
        onSimulation: () => {},
      });
      expect(outputs).toEqual(expected);
    }
  },
);

it("counts the expressions of an action in -generate, as TLC's Tool#getNextStates charges its cost models as it draws", () => {
  const reports: string[][] = [];
  simulate({
    source:
      "---- MODULE M ----\nEXTENDS Naturals\nVARIABLES x, n\nInit == x = 0 /\\ n = 0\nNext == n < 4 /\\ n' = n + 1 /\\ (x' \\in {x, x + 1} \\/ \\E e \\in 1..3 : x' = x * e)\n====",
    config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
    seed: 4n,
    traceDepth: 5,
    traceCount: 3n,
    aril: 0n,
    isGenerating: true,
    scheduler: "random",
    coverage: 1,
    onSimulation: (output) => {
      if (output.kind !== "coverage") return;
      reports.push(
        output.coverage.relations
          .filter((relation) => relation.label.startsWith("Next "))
          .flatMap((relation) =>
            relation.expressions.map(
              (expression) =>
                `${"|".repeat(expression.depth)}${expression.location}: ${expression.count}`,
            ),
          ),
      );
    },
  });
  expect(reports[0]).toEqual([
    "line 5, col 9 to line 5, col 13 of module M: 12",
    "|line 5, col 9 to line 5, col 9 of module M: 15",
    "line 5, col 18 to line 5, col 27 of module M: 12",
    "line 5, col 33 to line 5, col 49 of module M: 4",
    "line 5, col 54 to line 5, col 79 of module M: 8",
  ]);
});

it("charges the sets a state holds for each ENABLED of fairness in a behavior, as TLC's enabled enumerates them", () => {
  const reports: string[][] = [];
  simulate({
    source:
      "---- MODULE M ----\nEXTENDS Naturals\nVARIABLES s, x\nvars == <<s, x>>\nInit == s = {} /\\ x = 0\nAdd == x < 2 /\\ x' = x + 1 /\\ s' = s \\cup {x}\nLook == \\E c \\in s : c > 5\nNext == Add \\/ (Look /\\ UNCHANGED vars)\nSpec == Init /\\ [][Next]_vars /\\ WF_vars(Add) /\\ WF_vars(Look)\nProp == <>(x = 2)\n====",
    config: "SPECIFICATION Spec\nPROPERTY Prop\nCHECK_DEADLOCK FALSE",
    seed: 4n,
    traceDepth: 5,
    traceCount: 4n,
    aril: 0n,
    isGenerating: false,
    scheduler: "random",
    coverage: 1,
    onSimulation: (output) => {
      if (output.kind !== "coverage") return;
      reports.push(
        output.coverage.relations
          .filter((relation) => /^(Init|Add) /.test(relation.label))
          .flatMap((relation) =>
            relation.expressions.map(
              (expression) =>
                `${"|".repeat(expression.depth)}${expression.location}: ${expression.count}${expression.cost > 0 ? `:${expression.cost}` : ""}`,
            ),
          ),
      );
    },
  });
  expect(reports.at(-1)).toEqual([
    "line 5, col 9 to line 5, col 14 of module M: 1:10",
    "line 5, col 19 to line 5, col 23 of module M: 1",
    "line 6, col 8 to line 6, col 12 of module M: 8",
    "|line 6, col 8 to line 6, col 8 of module M: 12",
    "line 6, col 17 to line 6, col 26 of module M: 8",
    "line 6, col 31 to line 6, col 45 of module M: 8",
    "|line 6, col 36 to line 6, col 45 of module M: 8",
    "||line 6, col 36 to line 6, col 36 of module M: 8",
    "||line 6, col 43 to line 6, col 45 of module M: 8:30",
    "|||line 6, col 44 to line 6, col 44 of module M: 8",
  ]);
});

it.each([
  ["UNION (SUBSET {1, 2, 3})", "0", 7n, ["6", "|1", "||1:59", "|||1"]],
  [
    "{k \\in UNION (SUBSET {1, 2, 3}) : k < 3}",
    "0",
    5n,
    ["4", "|1:26", "||12", "||1", "|||1:39", "||||1"],
  ],
  [
    "UNION {{s \\in SUBSET {1} : s # {}}, {{2}}}",
    "{}",
    5n,
    ["4", "|1", "||1:14", "|||1:5", "||||4", "||||1", "|||1:2", "||||1"],
  ],
  [
    "{s \\in SUBSET {1, 2} : s # {2}} \\cup {{4}}",
    "{}",
    12n,
    ["11", "|5", "||5:20", "|||20", "|||5", "||5:95", "|||5"],
  ],
])(
  "draws each element of %s once in -generate, as TLC's EnumerableValue#elements converts the set to size it",
  (set, initial, states, costs) => {
    const totals: bigint[] = [];
    const reports: string[][] = [];
    for (const coverage of [undefined, 1]) {
      simulate({
        source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = ${initial}\nNext == x' \\in ${set}\nCon == x = ${initial}\n====`,
        config: "INIT Init\nNEXT Next\nCONSTRAINT Con\nCHECK_DEADLOCK FALSE",
        seed: 4n,
        traceDepth: 5,
        traceCount: 1n,
        aril: 0n,
        isGenerating: true,
        scheduler: "random",
        coverage,
        onSimulation: (output) => {
          if (output.kind === "summary") totals.push(BigInt(output.statistics.generatedStates));
          if (output.kind !== "coverage") return;
          reports.push(
            output.coverage.relations
              .filter((relation) => relation.label.startsWith("Next "))
              .flatMap((relation) =>
                relation.expressions.map(
                  (expression) =>
                    `${"|".repeat(expression.depth)}${expression.count}${expression.cost > 0 ? `:${expression.cost}` : ""}`,
                ),
              ),
          );
        },
      });
    }
    expect([totals, reports.at(-1)]).toEqual([[states, states], costs]);
  },
);

it.each([
  [
    "a tuple",
    "x' \\in ({1, 2} \\X {1}) /\\ x' # [e \\in {3} |-> e]",
    ["5", "|5:10", "||5", "||5", "5", "|5", "|5:5", "||5", "||5:10"],
  ],
  [
    "a record",
    "x' \\in [a : {1, 2}, b : {1}] /\\ [e \\in {\"c\"} |-> e] # x'",
    ["5", "|5:10", "||5", "||5", "5", "|5:5", "||5", "||5:10", "|5"],
  ],
  [
    "a bound tuple",
    "x = x /\\ \\E e \\in {1, 2} \\X {1} : e # [f \\in {3} |-> f] /\\ x' = e",
    ["10", "|5", "|5", "10", "|5", "|5:5", "||5", "||5:10", "5", "5:10", "|5", "|5"],
  ],
  [
    "a random tuple",
    "x' \\in RandomSubset(1, {1, 2} \\X {1}) /\\ x' # [e \\in {3} |-> e]",
    ["5", "|5", "||5:15", "|||5", "|||5", "5", "|5", "|5:5", "||5", "||5:10"],
  ],
])(
  "charges the set %s was drawn from in -generate when TLC's toFcnRcd converts it",
  (_title, next, costs) => {
    const reports: string[][] = [];
    simulate({
      source: `---- MODULE M ----\nEXTENDS Integers, Randomization\nVARIABLE x\nInit == x = 0\nNext == ${next}\n====`,
      config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
      seed: 4n,
      traceDepth: 5,
      traceCount: 1n,
      aril: 0n,
      isGenerating: true,
      scheduler: "random",
      coverage: 1,
      onSimulation: (output) => {
        if (output.kind !== "coverage") return;
        reports.push(
          output.coverage.relations
            .filter((relation) => relation.label.startsWith("Next "))
            .flatMap((relation) =>
              relation.expressions.map(
                (expression) =>
                  `${"|".repeat(expression.depth)}${expression.count}${expression.cost > 0 ? `:${expression.cost}` : ""}`,
              ),
            ),
        );
      },
    });
    expect(reports.at(-1)).toEqual(costs);
  },
);

describe.each([undefined, 1])("with coverage %s", (coverage) => {
  it.each([
    ["Printed", ["{}", "{1}"]],
    ["Printed \\cup {{2}}", ["{}", "{1}"]],
    ["Printed \\ {{2}}", ["{}", "{1}"]],
    ["UNION {Printed, {{2}}}", ["{}", "{1}", "{}", "{1}"]],
  ])(
    "converts y = %s once for every \\E over it in -generate, as TLC's size() keeps the converted set",
    (set, expected) => {
      const prints: string[] = [];
      simulate({
        source: `---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLES x, y\nInit == x = 0 /\\ y = ${set.replace("Printed", "{s \\in SUBSET {1} : PrintT(s)}")}\nNext == \\E e, f \\in y : x' = x + 1 /\\ y' = y\n====`,
        config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
        seed: 1n,
        traceDepth: 4,
        traceCount: 1n,
        aril: 0n,
        isGenerating: true,
        scheduler: "random",
        coverage,
        onSimulation: () => {},
        onPrint: (text) => prints.push(text),
      });
      expect(prints).toEqual(expected);
    },
  );
});

it.each([
  ["WF_x(y' # y)", ["[b |-> {1}, a |-> 0]", '[a |-> 2, b |-> "c"]', '[a |-> 2, b |-> "c"]']],
  [
    "[](x = 1 => <>(y.b # {1}))",
    ["[b |-> {1}, a |-> 0]", '[b |-> "c", a |-> 2]', '[a |-> 2, b |-> "c"]'],
  ],
])(
  "prints the records of a behavior as written after the state where PROPERTY %s fails to evaluate, as TLC's LiveCheck1 fingerprints one state at a time",
  (property, expected) => {
    const states: string[] = [];
    simulate({
      source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLES x, y\nInit == x = 0 /\\ y = [b |-> {1}, a |-> 0]\nNext == x' = x + 1 /\\ y' = [a |-> 2, b |-> "c"]\nProp == ${property}\n====`,
      config: "INIT Init\nNEXT Next\nPROPERTY Prop",
      seed: 1n,
      traceDepth: 2,
      traceCount: 1n,
      aril: 0n,
      isGenerating: false,
      scheduler: "random",
      onSimulation: (output) => {
        if (output.kind !== "behavior") return;
        states.push(
          ...output.printedStates.map((state) => state.slice(state.indexOf("y = ") + 4).trim()),
        );
      },
    });
    expect(states).toEqual(expected);
  },
);

// Deviation from TLC: Tool#getNextStates in -generate throws an UnsupportedOperationException at a CASE.
it("takes the arm of a CASE in -generate as the model checker does", () => {
  const traces: string[][] = [];
  const status = simulate({
    source:
      "---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nNext == CASE x < 3 -> x' = x + 1 [] OTHER -> x' = 0\nInv == x < 3\n====",
    config: "INIT Init\nNEXT Next\nINVARIANT Inv",
    seed: 4n,
    traceDepth: 5,
    traceCount: 1n,
    aril: 0n,
    isGenerating: true,
    scheduler: "random",
    onSimulation: (output) => {
      if (output.kind === "behavior") {
        traces.push(output.trace.map((step) => formatValue(step.state.x)));
      }
    },
  });
  expect([status, traces]).toEqual([12, [["0", "1", "2", "3"]]]);
});

const RANDOM_INTERVAL_PICKS: [string, string[]][] = [
  ["n >= 0 /\\ \\E i \\in 1 .. 2147483646 : x' = i /\\ n' = n + 1", ["854438104", "310654146"]],
  [
    "n >= 0 /\\ \\E i \\in 1 .. 2147483646 : i % 1000 = 7 /\\ x' = i /\\ n' = n + 1",
    ["1968678007", "1619243007"],
  ],
  [
    "n >= 0 /\\ \\E i \\in 1 .. 2147483646, j \\in 1 .. 2147483646 : x' = <<i, j>> /\\ n' = n + 1",
    ["<<854438104, 310654146>>", "<<28964565, 1787313811>>"],
  ],
  [
    'n >= 0 /\\ \\E s \\in {"a", "b", "c"}, i \\in 1 .. 2147483646 : x\' = <<s, i>> /\\ n\' = n + 1',
    ['<<"b", 310654146>>', '<<"c", 1787313811>>'],
  ],
  ["x' \\in 1 .. 2147483646 /\\ n' = n + 1", ["854438104", "310654146"]],
  ["x' \\in 1 .. 2147483646 /\\ x' % 1000 = 7 /\\ n' = n + 1", ["1968678007", "1619243007"]],
];

it.each(
  RANDOM_INTERVAL_PICKS.flatMap((pick) => [
    [...pick, false],
    [...pick, true],
  ]),
)(
  "draws the elements of an interval in -generate one at a time, as TLC's IntervalValue#elements(int) does (%s gives %j, covered: %s)",
  (next, picks, isCovered) => {
    const traces: string[][] = [];
    const status = simulate({
      source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLES x, n\nInit == x = 0 /\\ n = 0\nNext == ${next}\nInv == n < 2\n====`,
      config: "INIT Init\nNEXT Next\nINVARIANT Inv",
      seed: 4n,
      traceDepth: 3,
      traceCount: 1n,
      aril: 0n,
      isGenerating: true,
      scheduler: "random",
      coverage: isCovered ? 1 : undefined,
      onSimulation: (output) => {
        if (output.kind === "behavior") {
          traces.push(output.trace.map((step) => formatValue(step.state.x)));
        }
      },
    });
    expect([status, traces]).toEqual([12, [["0", ...picks]]]);
  },
);

const generateSubsets = (next: string, options: { isCovered: boolean }) => {
  const traces: string[][] = [];
  const status = simulate({
    source: `---- MODULE M ----\nEXTENDS Integers, TLC, FiniteSetsExt\nVARIABLES x, n\nInit == x = 0 /\\ n = 0\nNext == ${next}\nInv == n < 2\n====`,
    config: "INIT Init\nNEXT Next\nINVARIANT Inv",
    loadModule: loadOverriddenModule,
    overriddenModules: new Set(["FiniteSetsExt"]),
    seed: 4n,
    traceDepth: 3,
    traceCount: 1n,
    aril: 0n,
    isGenerating: true,
    scheduler: "random",
    coverage: options.isCovered ? 1 : undefined,
    onSimulation: (output) => {
      if (output.kind === "behavior") {
        traces.push(output.trace.map((step) => formatValue(step.state.x)));
      }
    },
  });
  return [status, ...traces];
};

const RANDOM_SUBSET_PICKS: [next: string, picks: string[]][] = [
  ["x' \\in kSubset(2, 1..6) /\\ n' = n + 1", ["{5, 6}", "{3, 6}"]],
  ["n >= 0 /\\ \\E e \\in kSubset(2, 1..6) : x' = e /\\ n' = n + 1", ["{5, 6}", "{4, 5}"]],
  [
    "n >= 0 /\\ \\E e \\in kSubset(2, 1..4), i \\in 1..3 : x' = <<e, i>> /\\ n' = n + 1",
    ["<<{2, 3}, 2>>", "<<{2, 4}, 2>>"],
  ],
  [
    "n >= 0 /\\ \\E i \\in 1..3, e \\in kSubset(2, 1..4) : x' = <<i, e>> /\\ n' = n + 1",
    ["<<2, {2, 3}>>", "<<1, {3, 4}>>"],
  ],
  [
    "n >= 0 /\\ \\E e \\in kSubset(1, 1..9) : x' = <<e, RandomElement(1..99)>> /\\ n' = n + 1",
    ["<<{5}, 70>>", "<<{5}, 23>>"],
  ],
  ["x' \\in kSubset(3, 1..9) /\\ 9 \\in x' /\\ n' = n + 1", ["{5, 6, 9}", "{2, 3, 9}"]],
  [
    "x' \\in kSubset(3, 3..5) /\\ RandomElement(1..9) = 1 /\\ n' = n + 1",
    ["{3, 4, 5}", "{3, 4, 5}"],
  ],
  [
    "n >= 0 /\\ \\E e \\in kSubset(1, 1..2), i \\in 1..2 : RandomElement(1..20) = 1 /\\ x' = <<e, i>> /\\ n' = n + 1",
    ["<<{2}, 1>>", "<<{2}, 1>>"],
  ],
  [
    "x' \\in kSubset(20, 1..40) /\\ n' = n + 1",
    [
      "{5, 6, 9, 12, 16, 17, 19, 20, 25, 26, 27, 28, 30, 31, 32, 34, 35, 36, 39, 40}",
      "{2, 6, 7, 12, 13, 16, 17, 19, 20, 22, 24, 25, 26, 29, 30, 34, 35, 36, 37, 38}",
    ],
  ],
];

it.each(
  RANDOM_SUBSET_PICKS.flatMap((pick) => [
    [...pick, false],
    [...pick, true],
  ]),
)(
  "draws the subsets of a kSubset in -generate as TLC's RandomSubsetGenerator does (%s gives %j, covered: %s)",
  (next, picks, isCovered) => {
    expect(generateSubsets(next, { isCovered })).toEqual([12, ["0", ...picks]]);
  },
);

it.each([
  "x' \\in kSubset(2, 1..3) /\\ 9 \\in x' /\\ n' = n + 1",
  "x' \\in kSubset(1, 1..2) /\\ RandomElement(1..3) = 7 /\\ n' = n + 1",
  "n >= 0 /\\ \\E e \\in kSubset(1, 1..2), f \\in kSubset(1, 1..3) : x' = e \\cup f /\\ 9 \\in x' /\\ n' = n + 1",
])("ends -generate over a kSubset whose subsets give no state (%s)", (next) => {
  expect(generateSubsets(next, { isCovered: false })).toEqual([11, ["0"]]);
});

it("draws the empty set from kSubset(0, Nat) in -generate", () => {
  expect(generateSubsets("x' \\in kSubset(0, Nat) /\\ n' = n + 1", { isCovered: false })).toEqual([
    12,
    ["0", "{}", "{}"],
  ]);
});

it.each([
  ["", false, "line 4, col 22 to line 4, col 34 of module M: 1:8"],
  ["", true, "line 4, col 22 to line 4, col 34 of module M: 1:8"],
  ["\nVIEW View", false, "line 4, col 22 to line 4, col 34 of module M: 1:24"],
  ["\nALIAS Alias", false, "line 4, col 22 to line 4, col 34 of module M: 1:24"],
])(
  "expands a set of a deadlocked behavior again as TLC's StatePrinter does after it prints the state, with config %j and -difftrace %s",
  (config, isDiffTrace, expected) => {
    const reports: (string | undefined)[] = [];
    simulate({
      source:
        "---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLES x, y\nInit == x = 0 /\\ y = SUBSET {1, 2}\nNext == x < 2 /\\ x' = x + 1 /\\ y' = y\nView == x\nAlias == [z |-> y]\n====",
      config: `INIT Init\nNEXT Next${config}`,
      seed: 4n,
      traceDepth: 5,
      traceCount: 1n,
      aril: 0n,
      isGenerating: false,
      scheduler: "random",
      coverage: 1,
      isDiffTrace,
      onSimulation: (output) => {
        if (output.kind !== "coverage") return;
        const expression = output.coverage.relations
          .flatMap((relation) => relation.expressions)
          .find((item) => item.location.startsWith("line 4, col 22 to"));
        reports.push(
          expression && `${expression.location}: ${expression.count}:${expression.cost}`,
        );
      },
    });
    expect(reports.at(-1)).toBe(expected);
  },
);

it.each([
  [
    "a stuttering step",
    "SPECIFICATION Spec\nPROPERTY Never",
    ["0@1 1@2 2@3 0@4 1@5", "0@1", "0@1"],
  ],
  [
    "a step back",
    "SPECIFICATION Fair\nPROPERTY Never",
    ["0@1 1@2 2@3 0@4 1@5", "0@1", "1@2", "2@3", "2@3 0@1"],
  ],
  [
    "two properties",
    "SPECIFICATION Spec\nPROPERTY Always Never",
    ["0@1 1@2 2@3 0@4 1@5 0@1 1@2 2@3 0@4 1@5", "0@1", "0@1"],
  ],
  [
    "an ALIAS",
    "SPECIFICATION Fair\nPROPERTY Never\nALIAS Alias",
    ["0@1 1@2 2@3 0@4 1@5", "10@1", "11@1", "12@1", "12@1 0@1"],
  ],
])(
  "evaluates the VIEW each time TLC's LiveCheck1 fingerprints a state of a simulated trace, for a counterexample with %s",
  (_title, config, expected) => {
    const prints: string[] = [];
    const lasso: OutputLine[][] = [];
    simulate({
      source:
        '---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLE x\nInit == x = 0\nNext == x\' = (x + 1) % 3\nFair == Init /\\ [][Next]_x /\\ WF_x(Next)\nSpec == Init /\\ [][Next]_x\nView == <<x, PrintT(<<x, TLCGet("level")>>)>>\nAlways == [](x = 1 => <>(x >= 0))\nNever == <>(x = 9)\nAlias == [x |-> x + 10]\n====',
      config: `${config}\nVIEW View\nCHECK_DEADLOCK FALSE`,
      seed: 4n,
      traceDepth: 4,
      traceCount: 1n,
      aril: 0n,
      isGenerating: false,
      scheduler: "random",
      onSimulation: () => {},
      onPrint: (text) => prints.push(text),
      onProgress: (progress) => {
        if (progress.kind !== "violation") return;
        lasso.push(...progress.violation.trace.map((step) => step.aliasOutput ?? []));
        lasso.push(progress.violation.traceOutput ?? []);
      },
    });
    expect(
      [prints, ...lasso].map((lines) =>
        lines.map((line) => String(line).slice(2, -2).replace(", ", "@")).join(" "),
      ),
    ).toEqual(expected);
  },
);

it.each([
  [false, "line 4, col 22 to line 4, col 34 of module M: 1:40"],
  [true, "line 4, col 22 to line 4, col 34 of module M: 1:24"],
])(
  "expands a set each time TLC formats a state of a simulated counterexample, with -difftrace %s",
  (isDiffTrace, expected) => {
    const reports: (string | undefined)[] = [];
    simulate({
      source:
        "---- MODULE M ----\nEXTENDS Integers\nVARIABLES x, y\nInit == x = 0 /\\ y = SUBSET {1, 2}\nNext == x' = x + 1 /\\ y' = y\nSpec == Init /\\ [][Next]_<<x, y>>\nView == <<x, {e \\in y : TRUE}>>\nProp == <>(x = 9)\n====",
      config: "SPECIFICATION Spec\nVIEW View\nPROPERTY Prop\nCHECK_DEADLOCK FALSE",
      seed: 4n,
      traceDepth: 4,
      traceCount: 1n,
      aril: 0n,
      isGenerating: false,
      scheduler: "random",
      coverage: 1,
      isDiffTrace,
      onSimulation: (output) => {
        if (output.kind !== "coverage") return;
        const expression = output.coverage.relations
          .flatMap((relation) => relation.expressions)
          .find((item) => item.location.startsWith("line 4, col 22 to"));
        reports.push(
          expression && `${expression.location}: ${expression.count}:${expression.cost}`,
        );
      },
    });
    expect(reports.at(-1)).toBe(expected);
  },
);

it.each([
  ["a violated invariant", "INVARIANT Inv", 1n, false, ["1:3", "1:3"]],
  ["two violations under -continue", "INVARIANT Inv", 2n, true, ["1:6", "1:6", "1:6"]],
  ["a violated liveness property", "PROPERTY Prop", 1n, false, ["1:6", "1:6"]],
])(
  "compares the states of a trace with their predecessors as often as TLC's SimulationWorker, for %s",
  (_title, check, traceCount, isContinued, expected) => {
    const counts: (string | undefined)[] = [];
    simulate({
      source:
        "---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLES y, z\nInit == y = <<3, 1, 2>> /\\ z = 0\nNext == y' = [i \\in 1..2 |-> i] /\\ z' = z\nSpec == Init /\\ [][Next]_<<y, z>>\nInv == TLCGet(\"level\") < 2\nProp == <>(z = 5)\n====",
      config: `SPECIFICATION Spec\n${check}`,
      seed: 4n,
      traceDepth: 5,
      traceCount,
      aril: 0n,
      isGenerating: false,
      scheduler: "random",
      coverage: 1,
      isContinued,
      onSimulation: (output) => {
        if (output.kind !== "coverage") return;
        const tuple = output.coverage.relations
          .flatMap((relation) => relation.expressions)
          .find((item) => item.location.startsWith("line 4, col 9 to"));
        counts.push(tuple && `${tuple.count}:${tuple.cost}`);
      },
    });
    expect(counts).toEqual(expected);
  },
);

const getDiffTraceOutputs = (definitions: string, options: { isDiffTrace: boolean }) => {
  const outputs: string[] = [];
  const status = simulate({
    source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLES y, z\nInit == y = 0 /\\ z = 0\n${definitions}\n====`,
    config: "INIT Init\nNEXT Next\nINVARIANT Inv\nVIEW View",
    seed: 4n,
    traceDepth: 6,
    traceCount: 1n,
    aril: 0n,
    isGenerating: false,
    scheduler: "random",
    isDiffTrace: options.isDiffTrace,
    onSimulation: (output) => {
      if (
        output.kind === "message" &&
        (output.level === MESSAGE_LEVEL.error || output.code === 1000)
      ) {
        outputs.push(output.message);
      }
      if (output.kind === "behavior") {
        for (const [index, step] of output.trace.entries())
          outputs.push(`${output.levels[index]}: ${formatValue(step.state.y)}`);
      }
    },
  });
  return [status, outputs];
};

it("drops a step under -difftrace whose VIEW keeps the same filter of Nat, where TLC's Simulator#printBehavior fingerprints the filter and crashes", () => {
  const definitions =
    "Next == y' = y + 1 /\\ z' = IF y = 0 THEN {m \\in Nat : m > 1} ELSE z\nInv == y < 3\nView == z";
  expect(getDiffTraceOutputs(definitions, { isDiffTrace: true })).toEqual([
    12,
    [
      "Invariant Inv is violated.",
      "1: 0",
      "2: 1",
      "difftrace requested: Shortened behavior by omitting finite stuttering (2 states), which is an artifact of simulation mode.\n",
    ],
  ]);
});

it("leaves out of each -difftrace state a filter of Nat that the step keeps, as TLC does a finite set, where TLC's StatePrinter crashes on the filter", () => {
  const printed: string[][] = [];
  const status = simulate({
    source:
      "---- MODULE M ----\nEXTENDS Naturals\nVARIABLES y, z\nInit == y = 0 /\\ z = 0\nNext == y' = y + 1 /\\ z' = IF y = 0 THEN {m \\in Nat : m > 1} ELSE z\nInv == y < 3\n====",
    config: "INIT Init\nNEXT Next\nINVARIANT Inv",
    seed: 4n,
    traceDepth: 6,
    traceCount: 1n,
    aril: 0n,
    isGenerating: false,
    scheduler: "random",
    isDiffTrace: true,
    onSimulation: (output) => {
      if (output.kind === "behavior") printed.push(output.printedStates);
    },
  });
  expect([status, printed]).toEqual([
    12,
    [
      [
        "/\\ y = 0\n/\\ z = 0\n",
        "/\\ y = 1\n/\\ z = {m \\in Nat : <expression line 5, col 55 to line 5, col 59 of module M> }\n",
        "/\\ y = 2\n",
        "/\\ y = 3\n",
      ],
    ],
  ]);
});

it("drops a step under -difftrace whose VIEW repeats the last one's, as TLC's Simulator#printBehavior does", () => {
  const definitions = "Next == y' = y + 1 /\\ z' = 1 - z\nInv == y < 4\nView == y \\div 2";
  expect(getDiffTraceOutputs(definitions, { isDiffTrace: true })).toEqual([
    12,
    [
      "Invariant Inv is violated.",
      "1: 0",
      "3: 2",
      "5: 4",
      "difftrace requested: Shortened behavior by omitting finite stuttering (2 states), which is an artifact of simulation mode.\n",
    ],
  ]);
});

const getPrintedViewOutputs = (
  definitions: string,
  config: string,
  options: { isDiffTrace: boolean },
) => {
  const printed: string[] = [];
  const outputs: unknown[][] = [];
  const status = simulate({
    source: `---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLE x\nInit == x = 0\n${definitions}\nView == IF PrintT(<<"view", x, TLCGet("level")>>) THEN x ELSE x\n====`,
    config,
    seed: 4n,
    traceDepth: 6,
    traceCount: 1n,
    aril: 0n,
    isGenerating: false,
    scheduler: "random",
    isDiffTrace: options.isDiffTrace,
    onSimulation: (output) => {
      if (output.kind === "behavior") {
        outputs.push(...output.trace.map((step) => step.aliasOutput ?? []));
      }
    },
    onPrint: (text) => printed.push(text),
  });
  return [status, printed, outputs];
};

it("evaluates the VIEW of both states once per -difftrace comparison, then of the state it prints, before the state, as TLC's Simulator#printBehavior does", () => {
  expect(
    getPrintedViewOutputs("Next == x' = x + 1\nInv == x < 2", `${SAFETY_CONFIG}\nVIEW View`, {
      isDiffTrace: true,
    }),
  ).toEqual([
    12,
    [],
    [
      ['<<"view", 0, 1>>'],
      ['<<"view", 1, 2>>', '<<"view", 0, 1>>', '<<"view", 1, 2>>'],
      ['<<"view", 2, 3>>', '<<"view", 1, 2>>', '<<"view", 2, 3>>'],
    ],
  ]);
});

it("prints what the VIEW prints in the -difftrace comparison that fails, after the states before it, as TLC's Simulator#printBehavior does", () => {
  const lines: string[] = [];
  simulate({
    source:
      '---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLE x\nInit == x = 0\nNext == x\' = x + 1\nInv == x < 3\nView == IF PrintT(<<"view", x>>) THEN (IF x < 2 THEN x ELSE x = "s") ELSE x\n====',
    config: `${SAFETY_CONFIG}\nVIEW View`,
    seed: 4n,
    traceDepth: 6,
    traceCount: 1n,
    aril: 0n,
    isGenerating: false,
    scheduler: "random",
    isDiffTrace: true,
    onSimulation: (output) =>
      printSimulation(
        {
          isTool: false,
          isDiffTrace: true,
          version: "master",
          print: (code, level, text) =>
            lines.push(formatMessage({ isTool: false }, code, level, text)),
          printOutput: (text) => lines.push(text),
        },
        output,
        0,
      ),
  });
  expect(lines.slice(lines.indexOf("Error: The behavior up to this point is:") + 1)).toEqual([
    '<<"view", 0>>',
    "State 1: <Init line 4, col 9 to line 4, col 13 of module M>\nx = 0\n",
    '<<"view", 1>>',
    '<<"view", 0>>',
    '<<"view", 1>>',
    "State 2: <Next line 5, col 9 to line 5, col 18 of module M>\nx = 1\n",
    '<<"view", 2>>',
    'Error: TLC threw an unexpected exception.\nThis was probably caused by an error in the spec or model.\nSee the User Output or TLC Console for clues to what happened.\nThe exception was a java.lang.RuntimeException\n: Attempted to check equality of integer 2 with non-integer:\n"s"',
  ]);
});

it.each([
  [
    "Next == x' = x + 1\nInv == x < 2",
    `${SAFETY_CONFIG}\nVIEW View`,
    [['<<"view", 0, 1>>'], ['<<"view", 1, 2>>'], ['<<"view", 2, 3>>']],
  ],
  ["Next == x' = 1 \\div 0\nInv == TRUE", `${SAFETY_CONFIG}\nVIEW View`, [['<<"view", 0, 1>>']]],
  [
    'Next == x\' = x + 1\nInv == x < 2\nAlias == [x |-> x + 10, p |-> PrintT(<<"alias", x>>)]',
    `${SAFETY_CONFIG}\nVIEW View\nALIAS Alias`,
    [
      ['<<"alias", 0>>', '<<"view", 10, 1>>'],
      ['<<"alias", 1>>', '<<"view", 11, 1>>'],
      ['<<"alias", 2>>', '<<"view", 12, 1>>'],
    ],
  ],
  [
    "Next == x' = x + 1\nInv == x < 2\nAlias == [y |-> x]",
    `${SAFETY_CONFIG}\nVIEW View\nALIAS Alias`,
    [[], [], []],
  ],
])(
  "evaluates the VIEW of each state it prints for %s, after the ALIAS and at level 1 on the alias's state, as TLC's StatePrinter fingerprints it",
  (definitions, config, outputs) => {
    expect(getPrintedViewOutputs(definitions, config, { isDiffTrace: false })[2]).toEqual(outputs);
  },
);

const FAILING_VIEW =
  "Next == y' = y + 1 /\\ z' = z\nInv == y < 3\nView == IF y < 2 THEN y ELSE y = \"s\"";

it("stops at a step whose VIEW fails under -difftrace, as TLC's Simulator#printBehavior does", () => {
  expect(getDiffTraceOutputs(FAILING_VIEW, { isDiffTrace: true })).toEqual([
    255,
    [
      "Invariant Inv is violated.",
      "1: 0",
      "2: 1",
      'TLC threw an unexpected exception.\nThis was probably caused by an error in the spec or model.\nSee the User Output or TLC Console for clues to what happened.\nThe exception was a java.lang.RuntimeException\n: Attempted to check equality of integer 2 with non-integer:\n"s"',
    ],
  ]);
});

it("prints each step whose VIEW fails without -difftrace, where TLC's StatePrinter fingerprints the step and crashes", () => {
  expect(getDiffTraceOutputs(FAILING_VIEW, { isDiffTrace: false })).toEqual([
    12,
    ["Invariant Inv is violated.", "1: 0", "2: 1", "3: 2", "4: 3"],
  ]);
});

it("prints a state whose function the RL scheduler fails to fingerprint, where TLC's StatePrinter fingerprints the state and crashes", () => {
  const outputs: string[] = [];
  const status = simulate({
    source:
      "---- MODULE M ----\nEXTENDS Naturals\nVARIABLES x, z\nRf[n \\in 0..2] == IF n = 0 THEN z ELSE Rf[n - 1] + 1\nInit == x = Rf /\\ z = 1\nNext == UNCHANGED <<x, z>>\n====",
    config: "INIT Init\nNEXT Next",
    seed: 4n,
    traceDepth: 3,
    traceCount: 1n,
    aril: 0n,
    isGenerating: false,
    scheduler: "rl",
    onSimulation: (output) => {
      if (output.kind === "message" && output.level === MESSAGE_LEVEL.error)
        outputs.push(output.message);
      if (output.kind === "behavior") {
        for (const step of output.trace) outputs.push(formatValue(step.state.x));
      }
    },
  });
  expect([status, outputs]).toEqual([
    151,
    [
      "In evaluation, the identifier z is either undefined or not an operator.\nline 4, col 33 to line 4, col 33 of module M",
      "[n \\in 0..2 |-> <expression line 4, col 19 to line 4, col 52 of module M>]",
    ],
  ]);
});

// Deviation from TLC: TLC prints the same counts, then RLSimulationWorker#postTrace throws a NullPointerException and TLC exits with 255.
it("learns from a behavior whose stuttering steps the liveness check drops under the RL scheduler", () => {
  let summary: SimulationStatistics | undefined;
  const status = simulate({
    source:
      "---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nNext == x' \\in {x, 1 - x}\nSpec == Init /\\ [][Next]_x /\\ WF_x(Next)\nLive == []<>(x = 0)\n====",
    config: "SPECIFICATION Spec\nPROPERTY Live",
    seed: 4n,
    traceDepth: 6,
    traceCount: 4n,
    aril: 0n,
    isGenerating: false,
    scheduler: "rl",
    onSimulation: (output) => {
      if (output.kind === "summary") summary = output.statistics;
    },
  });
  expect([status, summary?.generatedStates, summary?.traces, summary?.levelMean]).toEqual([
    0, 49, 4, 5,
  ]);
});

it.each([
  [
    "each state of the behavior",
    "INVARIANT Inv",
    10,
    undefined,
    "<<0, 1>> <<1, 2>> <<2, 3>> <<3, 4>>",
  ],
  ["the error state of an unbounded behavior", "INVARIANT Inv", 2147483647, undefined, "<<3, 4>>"],
  ["each state of a behavior file", "", 6, "t", "<<0, 1>> <<1, 2>> <<2, 3>> <<3, 4>> <<4, 5>>"],
  ["an initial state that violates an invariant", "INVARIANT InvInit", 10, undefined, "<<0, 1>>"],
  [
    "an initial state an invariant fails to evaluate on",
    "INVARIANT InvError",
    10,
    undefined,
    "<<0, 1>>",
  ],
])(
  'prints the VIEW of %s at the printed state\'s level, as TLC evaluates TLCGet("level") on that state',
  (_kind, config, traceDepth, behaviorFile, views) => {
    const lines: string[] = [];
    simulate({
      source:
        '---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLE x\nInit == x = 0\nNext == x\' \\in {x, x + 1}\nView == <<x, TLCGet("level")>>\nInv == x < 3\nInvInit == x > 0\nInvError == x + {} = 1\n====',
      config: `INIT Init\nNEXT Next\nVIEW View\n${config}`,
      seed: 4n,
      traceDepth,
      traceCount: 1n,
      aril: 0n,
      isGenerating: false,
      scheduler: "random",
      isViewPrinted: true,
      behaviorFile,
      writeFile: (_path, content) => {
        if (typeof content === "string") lines.push(content);
      },
      onSimulation: (output) =>
        printSimulation(
          {
            isTool: false,
            isDiffTrace: false,
            version: "master",
            print: (code, level, text) =>
              lines.push(formatMessage({ isTool: false }, code, level, text)),
            printOutput: (text) => lines.push(text),
          },
          output,
          Date.now(),
        ),
    });
    expect(
      lines
        .join("\n")
        .match(/<<\d, \d>>/g)
        ?.join(" "),
    ).toBe(views);
  },
);

it.each([false, true])(
  "reports a set beyond -maxSetSize as TLC's WrongInvocationException and prints the summary after the behavior (generating: %s)",
  (isGenerating) => {
    const outputs: string[] = [];
    const status = simulate({
      source:
        "---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nNext == \\E k \\in {a + b : a \\in 1..4, b \\in 1..4} : x' = k\n====",
      config: "INIT Init\nNEXT Next",
      seed: 4n,
      traceDepth: 3,
      traceCount: 2n,
      aril: 0n,
      isGenerating,
      scheduler: "random",
      maxSetSize: 4,
      onSimulation: (output) => {
        if (output.kind === "message" && output.level === MESSAGE_LEVEL.error)
          outputs.push(output.message);
        if (output.kind === "behavior") outputs.push("behavior");
        if (output.kind === "summary") outputs.push("summary");
      },
    });
    expect([status, outputs]).toEqual([
      255,
      [
        "TLC threw an unexpected exception.\nThis was probably caused by an error in the spec or model.\nSee the User Output or TLC Console for clues to what happened.\nThe exception was a util.WrongInvocationException\n: Attempted to construct a set with too many elements (>4).",
        "behavior",
        "summary",
      ],
    ]);
  },
);

it("counts the successor that exceeds -maxSetSize, as TLC's SimulationWorker does before it adds the state", () => {
  const counts: number[][] = [];
  const status = simulate({
    source:
      "---- MODULE M ----\nEXTENDS Naturals\nVARIABLES x, y\nInit == x = 0 /\\ y = 0\nNext == x' \\in 1..5 /\\ y' = 0\n====",
    config: "INIT Init\nNEXT Next",
    seed: 5n,
    traceDepth: 3,
    traceCount: 2n,
    aril: 0n,
    isGenerating: false,
    scheduler: "random",
    maxSetSize: 3,
    coverage: 1,
    onSimulation: (output) => {
      if (output.kind !== "coverage") return;
      const next = output.coverage.relations[1];
      counts.push([next.distinct, next.generated]);
    },
  });
  expect([status, counts]).toEqual([255, [[4, 4]]]);
});

it("keeps the incomplete step of a successor error under -difftrace, where TLC's TLCStateMut#fingerPrint crashes", () => {
  const definitions =
    "Next == \\/ y < 2 /\\ y' = y + 1 /\\ z' = z\n        \\/ y = 2 /\\ y' = y + 1\nInv == TRUE\nView == y \\div 2";
  const outputs = getDiffTraceOutputs(definitions, { isDiffTrace: true });
  expect(outputs[1]).toEqual([
    "Successor state is not completely specified by action Next of the next-state relation. The following variable is not defined: z.\n",
    "1: 0",
    "3: 2",
    "4: 3",
    "difftrace requested: Shortened behavior by omitting finite stuttering (1 states), which is an artifact of simulation mode.\n",
  ]);
});

it("reports an initial conjunct it evaluates whole at the instance that holds it, as TLC's Tool does", () => {
  const messages: string[] = [];
  simulate({
    source:
      "---- MODULE M ----\nEXTENDS Naturals\nVARIABLES x, y\nI(j) == INSTANCE N WITH k <- j\nSpec == I(0)!Init /\\ I(0)!Sum /\\ [][UNCHANGED <<x, y>>]_<<x, y>>\n====\n",
    config: "SPECIFICATION Spec\n",
    loadModule: (name) =>
      name === "N"
        ? "---- MODULE N ----\nEXTENDS Naturals\nCONSTANT k\nVARIABLES x, y\nSum == 1 + 1\nBad == x + 1\nInit == x = k /\\ y = 0\n====\n"
        : undefined,
    seed: 4n,
    traceDepth: 3,
    traceCount: 1n,
    aril: 0n,
    isGenerating: false,
    scheduler: "random",
    onSimulation: (output) => {
      if (output.kind === "message" && output.level === MESSAGE_LEVEL.error)
        messages.push(output.message);
    },
  });
  expect(messages).toEqual([
    "TLC threw an unexpected exception.\nThis was probably caused by an error in the spec or model.\nSee the User Output or TLC Console for clues to what happened.\nThe exception was a java.lang.RuntimeException\n: In computing initial states, TLC expected a boolean expression,\nbut instead found 2.\nline 4, col 1 to line 4, col 30 of module M",
  ]);
});

it("checks the assumptions of a specification without variables and then finds no initial state, as TLC's Simulator does without an initial predicate", () => {
  const printed: string[] = [];
  const messages: string[] = [];
  const status = simulate({
    source: "---- MODULE M ----\nEXTENDS Naturals, TLC\nCONSTANT N\nASSUME PrintT(N + 1)\n====",
    config: "CONSTANT N = 3",
    seed: 7n,
    traceDepth: 3,
    traceCount: 2n,
    aril: 0n,
    isGenerating: false,
    scheduler: "random",
    onPrint: (text) => printed.push(text),
    onSimulation: (output) => {
      if (output.kind === "message") messages.push(`${output.code} ${output.message}`);
    },
  });
  expect([status, printed, messages]).toEqual([
    255,
    ["4"],
    [
      "2269 Computed 0 initial states...",
      "2118 There is no state satisfying the initial state predicate.",
    ],
  ]);
});

const getStopTotals = (
  source: string,
  config: string,
  traceDepth: number,
  traceCount: bigint,
  options: { isContinued: boolean },
) => {
  let summary: SimulationStatistics | undefined;
  const status = simulate({
    source,
    config,
    seed: 4n,
    traceDepth,
    traceCount,
    aril: 0n,
    isGenerating: false,
    scheduler: "random",
    isContinued: options.isContinued,
    onSimulation: (output) => {
      if (output.kind === "summary") summary = output.statistics;
    },
  });
  return [status, summary?.generatedStates, summary?.traces];
};

it("stops simulating about 150 states after a deadlock, as TLC's worker does until its main thread stops it", () => {
  const totals = getStopTotals(
    "---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\nInit == x = 0\nNext == (x = 2 /\\ x' = 3) \\/ (x < 3 /\\ x' = (x + 1) % 3)\n====",
    "INIT Init\nNEXT Next",
    15,
    20000n,
    { isContinued: false },
  );
  expect(totals).toEqual([11, 154, 30]);
});

it("finishes every behavior when fewer than 150 states remain after a deadlock, as TLC's worker does", () => {
  const totals = getStopTotals(
    "---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nNext == x < 20 /\\ x' = x + 1\nSpec == x = 0 /\\ [][Next]_x /\\ WF_x(Next)\nProp == <>(x = 20)\n====",
    "SPECIFICATION Spec\nPROPERTY Prop",
    30,
    8n,
    { isContinued: false },
  );
  expect(totals).toEqual([11, 161, 8]);
});

it("reports the liveness violation of a behavior after a deadlock, which TLC's LiveCheck1 prints as the worker goes on", () => {
  const reported: string[] = [];
  const status = simulate({
    source:
      "---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\nA == x = 2 /\\ x' = 3\nB == x < 3 /\\ x' = (x + 1) % 3\nInit == x = 0\nNext == A \\/ B\nSpec == Init /\\ [][Next]_x /\\ WF_x(B) /\\ WF_x(A)\nProp == <>(x = 3)\n====",
    config: "SPECIFICATION Spec\nPROPERTY Prop",
    seed: 4n,
    traceDepth: 15,
    traceCount: 30n,
    aril: 0n,
    isGenerating: false,
    scheduler: "random",
    onSimulation: (output) => {
      if (output.kind === "message" && output.level === MESSAGE_LEVEL.error)
        reported.push(output.message);
      if (output.kind === "summary") reported.push(`${output.statistics.generatedStates} states`);
    },
    onProgress: (progress) => {
      if (progress.kind === "violation")
        reported.push(
          `${progress.violation.name}: ${progress.violation.trace.map((step) => formatValue(step.state.x)).join(" ")}`,
        );
    },
  });
  expect([status, reported]).toEqual([11, ["Deadlock reached.", "88 states", "Prop: 0 1 2"]]);
});

it("stops simulating about 150 states after an error that -continue can't continue, as TLC's worker does", () => {
  const totals = getStopTotals(
    "---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nNext == x < 2 /\\ x' = x + 1\nInv == x < 2 \\/ (CHOOSE y \\in {} : TRUE)\n====",
    "INIT Init\nNEXT Next\nINVARIANT Inv",
    6,
    2000n,
    { isContinued: true },
  );
  expect(totals).toEqual([76, 153, 77]);
});

const WORKERS =
  '---- MODULE W ----\nEXTENDS Naturals, TLC\nVARIABLE x\nInit == x = 0\nNext == x\' \\in {x + 1, x + 2}\nInv == x < 7\nShow == PrintT(<<TLCGet("stats").worker, TLCGet("diameter"), x>>)\nShown == Show /\\ Next\nDrawn == Show /\\ x\' = x + RandomElement({1, 2})\nCounted == TLCSet(1, TLCGet(1) + 1) /\\ PrintT(<<TLCGet("stats").worker, TLCGet(1)>>) /\\ Next\nCounting == x = 0 /\\ TLCSet(1, 0)\nCount == PrintT(<<"post", TLCGet(1)>>)\nConfig == PrintT(<<TLCGet("config").traces, TLCGet("config").worker>>)\nCountingAll == Counting /\\ PrintT(<<"init", TLCGet("all")>>)\nAll == PrintT(<<"all", TLCGet("all")>>)\nNamed == TLCSet("s:n", x) /\\ TLCSet("s:m", TLCGet("stats").worker) /\\ Next\nAllNamed == PrintT(<<"named", TLCGet("all:named")>>)\nOnly == (IF TLCGet("stats").worker = 0 THEN TLCSet(2, x) ELSE TLCSet(3, x)) /\\ Next\nExtra == (TLCGet("stats").worker = 1 => TLCSet(3, x)) /\\ Next\nFailing == IF TLCGet("stats").worker = 0 /\\ x >= 3 THEN 1 \\div 0 = 1 ELSE Next\nLive == <>(x > 100)\nFirstInv == TLCGet("stats").worker # 0 \\/ x < 7\nPosted == TLCSet(5, 1) /\\ TLCSet("s:k", 2) /\\ PrintT(<<"posted", TLCGet("all"), TLCGet("all:named")>>)\nBig == x > 3\nZero == x = 0\nNever == x = 100\nPossible == PrintT(<<"possible", TLCGet("s:_possible")>>)\nRead == PrintT(<<TLCGet("stats").worker, x, TLCGet("s:_possible")>>) /\\ Next\n====';

const getWorkerLines = (
  config: string,
  workers: number,
  traceCount: bigint,
  traceDepth: number,
  options: { isContinued?: boolean } = {},
) => {
  const lines: string[] = [];
  const status = simulate({
    source: WORKERS,
    config,
    seed: 4n,
    workers,
    traceDepth,
    traceCount,
    aril: 0n,
    isGenerating: false,
    scheduler: "random",
    isContinued: options.isContinued === true,
    onPrint: (text) => lines.push(text),
    onSimulation: (output) =>
      printSimulation(
        {
          isTool: false,
          isDiffTrace: false,
          version: "master",
          print: (code, level, text) =>
            lines.push(formatMessage({ isTool: false }, code, level, text)),
          printOutput: (text) => lines.push(text),
        },
        output,
        Date.now(),
      ),
  });
  return {
    status,
    lines: lines.filter((line) => !line.startsWith("Computed ") && !line.startsWith("Finished ")),
  };
};

it("simulates num behaviors on each worker and prints the statistics TLC's workers share", () => {
  const simulated = getWorkerLines("INIT Init\nNEXT Next", 2, 5n, 10);
  expect([simulated.status, simulated.lines]).toEqual([
    0,
    [
      "Progress: 201 states checked, 10 traces generated (trace length: mean=7, var(x)=13, sd=4)",
      "The number of states generated: 201\nSimulation using seed 4 and aril 0",
    ],
  ]);
});

it("keeps the trace-length variance whole past 2^32, where TLC's packed m2 wraps to var(x)=66399434", () => {
  const lines: string[] = [];
  simulate({
    source:
      "---- MODULE Wrap ----\nEXTENDS Naturals\nVARIABLE x\nInit == x \\in {0, 70000}\nNext == x < 70000 /\\ x' = x + 1\n====",
    config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
    seed: 4n,
    traceDepth: 100000,
    traceCount: 8n,
    aril: 0n,
    isGenerating: false,
    scheduler: "random",
    onSimulation: (output) =>
      printSimulation(
        {
          isTool: false,
          isDiffTrace: false,
          version: "master",
          print: (_code, _level, text) => lines.push(text),
          printOutput: (text) => lines.push(text),
        },
        output,
        Date.now(),
      ),
  });
  expect(lines.filter((line) => line.startsWith("Progress"))).toEqual([
    "Progress: 210002 states checked, 8 traces generated (trace length: mean=26251, var(x)=1020836611, sd=31951)",
  ]);
});

it.each([
  [
    2,
    [
      ["<<0, 1, 0>>", "<<0, 1, 2>>", "<<0, 1, 3>>", "<<0, 2, 0>>", "<<0, 2, 2>>", "<<0, 2, 4>>"],
      ["<<0, 3, 0>>", "<<0, 3, 2>>", "<<0, 3, 4>>"],
      ["<<1, 1, 0>>", "<<1, 1, 1>>", "<<1, 1, 3>>", "<<1, 2, 0>>", "<<1, 2, 1>>", "<<1, 2, 3>>"],
      ["<<1, 3, 0>>", "<<1, 3, 1>>", "<<1, 3, 2>>"],
    ].flat(),
    "Progress: 37 states checked, 6 traces generated (trace length: mean=1, var(x)=4, sd=2)",
  ],
  [
    3,
    [
      ["<<0, 1, 0>>", "<<0, 1, 2>>", "<<0, 1, 3>>", "<<0, 2, 0>>", "<<0, 2, 2>>", "<<0, 2, 4>>"],
      ["<<0, 3, 0>>", "<<0, 3, 2>>", "<<0, 3, 4>>"],
      ["<<1, 1, 0>>", "<<1, 1, 1>>", "<<1, 1, 3>>", "<<1, 2, 0>>", "<<1, 2, 1>>", "<<1, 2, 3>>"],
      ["<<1, 3, 0>>", "<<1, 3, 1>>", "<<1, 3, 2>>"],
      ["<<2, 1, 0>>", "<<2, 1, 1>>", "<<2, 1, 2>>", "<<2, 2, 0>>", "<<2, 2, 1>>", "<<2, 2, 2>>"],
      ["<<2, 3, 0>>", "<<2, 3, 1>>", "<<2, 3, 3>>"],
    ].flat(),
    "Progress: 55 states checked, 9 traces generated (trace length: mean=1, var(x)=4, sd=2)",
  ],
])(
  "draws the behaviors of each of %i workers from the generator TLC's Simulator seeds for it",
  (workers, printed, progress) => {
    const lines = getWorkerLines("INIT Init\nNEXT Shown", workers, 3n, 3).lines;
    expect([lines.filter((line) => line.startsWith("<<")).sort(), lines.at(-2)]).toEqual([
      printed,
      progress,
    ]);
  },
);

it("draws RandomElement from a generator of each worker's own, as TLC's RandomEnumerableValues does per thread", () => {
  const lines = getWorkerLines("INIT Init\nNEXT Drawn", 2, 2n, 3).lines;
  expect(lines.filter((line) => line.startsWith("<<")).sort()).toEqual([
    "<<0, 1, 0>>",
    "<<0, 1, 2>>",
    "<<0, 1, 4>>",
    "<<0, 2, 0>>",
    "<<0, 2, 2>>",
    "<<0, 2, 3>>",
    "<<1, 1, 0>>",
    "<<1, 1, 2>>",
    "<<1, 1, 4>>",
    "<<1, 2, 0>>",
    "<<1, 2, 2>>",
    "<<1, 2, 3>>",
  ]);
});

it("keeps the registers of each worker, which TLC's Simulator sets from the initial predicate and reads from the first worker", () => {
  const lines = getWorkerLines("INIT Counting\nNEXT Counted\nPOSTCONDITION Count", 2, 2n, 2).lines;
  expect(lines.filter((line) => line.startsWith("<<")).sort()).toEqual([
    '<<"post", 4>>',
    "<<0, 1>>",
    "<<0, 2>>",
    "<<0, 3>>",
    "<<0, 4>>",
    "<<1, 1>>",
    "<<1, 2>>",
    "<<1, 3>>",
    "<<1, 4>>",
  ]);
});

it.each([
  [
    "all",
    "Counted",
    "INIT CountingAll\nNEXT Counted\nPOSTCONDITION All",
    ['<<"init", <<<<0, 0>>>>>>', '<<"all", <<<<4, 4>>>>>>'],
  ],
  ["all", "Extra", "INIT Counting\nNEXT Extra\nPOSTCONDITION All", ['<<"all", <<<<0, 0>>>>>>']],
  [
    "all:named",
    "Named",
    "INIT Counting\nNEXT Named\nPOSTCONDITION AllNamed",
    ['<<"named", ("s:n" :> <<2, 1>> @@ "s:m" :> <<0, 1>>)>>'],
  ],
])(
  "gives each register of the first worker a value per worker in TLCGet(%j) under NEXT %s, as TLC's Simulator does",
  (_key, _next, config, printed) => {
    const simulated = getWorkerLines(config, 2, 2n, 2);
    expect([simulated.status, simulated.lines.filter((line) => line.startsWith('<<"'))]).toEqual([
      0,
      printed,
    ]);
  },
);

it("fails on a register that a worker never set in TLCGet(\"all\"), where TLC's Simulator puts null in the worker's tuple", () => {
  const simulated = getWorkerLines("INIT Counting\nNEXT Only\nPOSTCONDITION All", 2, 2n, 2);
  expect([simulated.status, simulated.lines[0].split("\n").at(-1)]).toEqual([
    10,
    "TLCGet(2) was undefined.",
  ]);
});

it("sets the registers of every worker from a postcondition, as TLC's Simulator does from its own thread", () => {
  const simulated = getWorkerLines("INIT Counting\nNEXT Next\nPOSTCONDITION Posted", 2, 2n, 2);
  expect([simulated.status, simulated.lines[0]]).toEqual([
    0,
    '<<"posted", (1 :> <<0, 0>> @@ 5 :> <<1, 1>>), ("s:k" :> <<2, 2>>)>>',
  ]);
});

it("gives each worker's _POSSIBLE counts in TLCGet(\"all:named\"), each from the counts of the initial states, as TLC's workers keep them", () => {
  const simulated = getWorkerLines(
    "INIT Init\nNEXT Next\n_POSSIBLE Big Zero\nPOSTCONDITION AllNamed\nPOSTCONDITION Possible",
    2,
    3n,
    4,
  );
  expect([simulated.status, simulated.lines.slice(0, 2)]).toEqual([
    0,
    [
      '<< "named",\n   ("s:_possible" :> <<[Big |-> 13, Zero |-> 1], [Big |-> 12, Zero |-> 1]>>) >>',
      '<<"possible", [Big |-> 13, Zero |-> 1]>>',
    ],
  ]);
});

it("reads the worker's own _POSSIBLE counts on each worker, as TLC's workers do", () => {
  const simulated = getWorkerLines("INIT Init\nNEXT Read\n_POSSIBLE Big Zero", 2, 2n, 3);
  expect([simulated.status, simulated.lines.slice(0, 12)]).toEqual([
    0,
    [
      "<<0, 0, [Big |-> 0, Zero |-> 1]>>",
      "<<0, 2, [Big |-> 0, Zero |-> 1]>>",
      "<<0, 3, [Big |-> 1, Zero |-> 1]>>",
      "<<1, 0, [Big |-> 0, Zero |-> 1]>>",
      "<<1, 1, [Big |-> 0, Zero |-> 1]>>",
      "<<1, 3, [Big |-> 0, Zero |-> 1]>>",
      "<<0, 0, [Big |-> 3, Zero |-> 1]>>",
      "<<0, 2, [Big |-> 3, Zero |-> 1]>>",
      "<<0, 4, [Big |-> 4, Zero |-> 1]>>",
      "<<1, 0, [Big |-> 2, Zero |-> 1]>>",
      "<<1, 1, [Big |-> 2, Zero |-> 1]>>",
      "<<1, 3, [Big |-> 2, Zero |-> 1]>>",
    ],
  ]);
});

it("adds up the _POSSIBLE counts of every worker, counting an initial state's witness once where TLC counts it once per worker", () => {
  const simulated = getWorkerLines("INIT Init\nNEXT Next\n_POSSIBLE Big Zero Never", 3, 3n, 4);
  expect([simulated.status, simulated.lines.slice(0, 2)]).toEqual([
    10,
    [
      "[Big |-> 34, Zero |-> 1, Never |-> 0]",
      "Error: The _POSSIBLE predicate Never at line 26, col 10 to line 26, col 16 of module W was never witnessed.\nOthers may be unwitnessed too; only witnessed predicates appear with a\nnon-zero count in the record printed above.\nSee https://explain.tlapl.us/possible-conditions for additional details.",
    ],
  ]);
});

it('counts the behaviors of every worker in TLCGet("config")', () => {
  const lines = getWorkerLines("INIT Init\nNEXT Next\nINVARIANT Config", 2, 3n, 2).lines;
  expect(lines[0]).toBe("<<6, 2>>");
});

it("prints the violations of every worker in turn under -continue", () => {
  const simulated = getWorkerLines("INIT Init\nNEXT Next\nINVARIANT Inv", 2, 2n, 10, {
    isContinued: true,
  });
  const getViolation = (values: number[]) => [
    "Error: Invariant Inv is violated.",
    "Error: The behavior up to this point is:",
    ...values.map((value, index) =>
      index === 0
        ? `State 1: <Init line 4, col 9 to line 4, col 13 of module W>\nx = ${value}\n`
        : `State ${index + 1}: <Next line 5, col 9 to line 5, col 29 of module W>\nx = ${value}\n`,
    ),
    "The number of states generated: 36\nSimulation using seed 4 and aril 0",
  ];
  expect(simulated.lines).toEqual([
    ...[
      [0, 2, 3, 5, 7],
      [0, 1, 3, 4, 6, 7],
      [0, 2, 3, 5, 7],
      [0, 2, 3, 4, 5, 7],
    ].flatMap(getViolation),
    "Progress: 36 states checked, 4 traces generated (trace length: mean=0, var(x)=0, sd=0)",
  ]);
});

it.each([
  ["an evaluation error", "NEXT Failing", 255, 105],
  ["a liveness violation", "NEXT Next\nPROPERTY Live", 13, 111],
])(
  "keeps the other worker simulating after %s ends one worker, as TLC's workers do until the Simulator stops them",
  (_outcome, config, status, states) => {
    const simulated = getWorkerLines(`INIT Init\n${config}`, 2, 10n, 5);
    expect([
      simulated.status,
      simulated.lines.filter(
        (line) => line.startsWith("Progress") || line.startsWith("The number of states"),
      ),
    ]).toEqual([
      status,
      [
        `The number of states generated: ${states}\nSimulation using seed 4 and aril 0`,
        `Progress: ${states} states checked, 11 traces generated (trace length: mean=3, var(x)=4, sd=2)`,
      ],
    ]);
  },
);

it("reports the liveness violation another worker finds after the first worker's error, though the first worker finds more errors", () => {
  const reported: string[] = [];
  const status = simulate({
    source: WORKERS,
    config: "INIT Init\nNEXT Next\nINVARIANT FirstInv\nPROPERTY Live",
    seed: 4n,
    workers: 2,
    traceDepth: 5,
    traceCount: 10n,
    aril: 0n,
    isGenerating: false,
    scheduler: "random",
    onSimulation: (output) => {
      if (output.kind === "message" && output.level === MESSAGE_LEVEL.error)
        reported.push(output.message);
      if (output.kind === "summary") reported.push(`${output.statistics.generatedStates} states`);
    },
    onProgress: (progress) => {
      if (progress.kind === "violation")
        reported.push(
          `${progress.violation.name}: ${progress.violation.trace.map((step) => formatValue(step.state.x)).join(" ")}`,
        );
    },
  });
  expect([status, reported]).toEqual([
    12,
    ["Invariant FirstInv is violated.", "91 states", "Live: 0 1 3 4 6 7"],
  ]);
});

const SIM =
  '---- MODULE Sim ----\nEXTENDS Naturals, TLC\nVARIABLE x\nInit == x = 0\nNext == x\' \\in {x + 1, x + 2}\nInv == x < 5\nFalse == FALSE\nNumber == 42\nDivided == 1 \\div 0\nState == x > 0\nPrinted == PrintT(<<"periodic", TLCGet("diameter")>>)\nRand == PrintT(<<RandomElement(1..1000000), RandomElement(1..1000000)>>)\nStepped == x\' = x + RandomElement({1, 2})\nLeveled == PrintT(<<"level", TLCGet("level")>>)\n====';

const getSimulatedLines = (config: string, traceCount: bigint, clock?: Clock) => {
  const lines: string[] = [];
  const status = simulate({
    source: SIM,
    config: `INIT Init\n${config}`,
    seed: 4n,
    traceDepth: 10,
    traceCount,
    clock,
    aril: 0n,
    isGenerating: false,
    scheduler: "random",
    onPrint: (text) => lines.push(text),
    onSimulation: (output) =>
      printSimulation(
        {
          isTool: false,
          isDiffTrace: false,
          version: "master",
          print: (code, level, text) =>
            lines.push(formatMessage({ isTool: false }, code, level, text)),
          printOutput: (text) => lines.push(text),
        },
        output,
        Date.now(),
      ),
  });
  return [
    status,
    lines.slice(lines.findIndex((line) => line.startsWith("Finished computing")) + 1),
  ];
};

it.each([
  [
    "False",
    "Next",
    10,
    "Error: Assumption line 7, col 10 to line 7, col 14 of module Sim is false.",
    101,
  ],
  ["Number", "Next", 255, "TLC Bug: Progress report thread died.", 101],
  ["Divided", "Next", 255, "TLC Bug: Progress report thread died.", 101],
  ["State", "Next", 255, "TLC Bug: Progress report thread died.", 101],
  ["Printed", "Next", 0, '<<"periodic", 0>>', 101],
  ["Leveled", "Next", 0, '<<"level", 1>>', 101],
  ["Rand", "Stepped", 0, "<<730610, 918715>>", 51],
])(
  "evaluates _PERIODIC %s under %s after the last progress report, as TLC's ProgressReport thread does, and exits %i as model checking does",
  (name, next, status, line, states) => {
    expect(getSimulatedLines(`NEXT ${next}\n_PERIODIC ${name}`, 5n)).toEqual([
      status,
      [
        `Progress: ${states} states checked, 5 traces generated (trace length: mean=10, var(x)=0, sd=0)`,
        line,
        `The number of states generated: ${states}\nSimulation using seed 4 and aril 0`,
      ],
    ]);
  },
);

it("evaluates _PERIODIC after the summary of a behavior that violates an invariant, as TLC's ProgressReport does", () => {
  expect(getSimulatedLines("NEXT Next\n_PERIODIC False\nINVARIANT Inv", 5n)).toEqual([
    12,
    [
      "Error: Invariant Inv is violated.",
      "Error: The behavior up to this point is:",
      "State 1: <Init line 4, col 9 to line 4, col 13 of module Sim>\nx = 0\n",
      "State 2: <Next line 5, col 9 to line 5, col 29 of module Sim>\nx = 2\n",
      "State 3: <Next line 5, col 9 to line 5, col 29 of module Sim>\nx = 3\n",
      "State 4: <Next line 5, col 9 to line 5, col 29 of module Sim>\nx = 5\n",
      "The number of states generated: 29\nSimulation using seed 4 and aril 0",
      "Progress: 29 states checked, 5 traces generated (trace length: mean=0, var(x)=0, sd=0)",
      "Error: Assumption line 7, col 10 to line 7, col 14 of module Sim is false.",
    ],
  ]);
});

it("stops at the progress report every minute that finds _PERIODIC FALSE and reports again, as TLC's Simulator does, and exits 10 as model checking does", () => {
  let now = 0;
  const progress =
    "Progress: 199 states checked, 10 traces generated (trace length: mean=10, var(x)=0, sd=0)";
  const error = "Error: Assumption line 7, col 10 to line 7, col 14 of module Sim is false.";
  expect(
    getSimulatedLines("NEXT Next\n_PERIODIC False", 10n, { now: () => (now += 60000) }),
  ).toEqual([
    10,
    [
      progress,
      error,
      progress,
      error,
      "The number of states generated: 199\nSimulation using seed 4 and aril 0",
    ],
  ]);
});

it("reports no more progress once _PERIODIC fails to evaluate to a boolean, as TLC's ProgressReport dies, and exits 255 as model checking does", () => {
  let now = 0;
  expect(
    getSimulatedLines("NEXT Next\n_PERIODIC Number", 10n, { now: () => (now += 60000) }),
  ).toEqual([
    255,
    [
      "Progress: 199 states checked, 10 traces generated (trace length: mean=10, var(x)=0, sd=0)",
      "TLC Bug: Progress report thread died.",
      "The number of states generated: 201\nSimulation using seed 4 and aril 0",
    ],
  ]);
});

it("reads the first worker's register and sets every worker's in a progress report's _PERIODIC with -workers 2, as TLC's ProgressReport thread does", () => {
  let now = 0;
  const printed: string[] = [];
  const status = simulate({
    clock: { now: () => (now += 60000) },
    source:
      '---- MODULE SR ----\nEXTENDS Naturals, TLC, TLCExt\nVARIABLE x\nInit == x = 0 /\\ TLCSet(1, 0)\nNext == x\' = x + 1 /\\ TLCSet(1, TLCGet("stats").worker + 10)\nInv == x >= 0 /\\ (TLCGetOrDefault(2, 0) > 0 => TLCSet("exit", TRUE))\nPeriodic == TLCSet(2, TLCGet(1))\nPost == PrintT(TLCGet("all"))\n====',
    config:
      "INIT Init\nNEXT Next\nINVARIANT Inv\n_PERIODIC Periodic\nPOSTCONDITION Post\nCHECK_DEADLOCK FALSE",
    seed: 4n,
    workers: 2,
    traceDepth: 10,
    traceCount: 20n,
    aril: 0n,
    isGenerating: false,
    scheduler: "random",
    onPrint: (text) => printed.push(text),
    onSimulation: () => {},
  });
  expect([status, printed]).toEqual([0, ["<<<<10, 11>>, <<10, 10>>>>"]]);
});

it("reads TLCGet(\"diameter\") as 0 in a progress report during a behavior, as TLC's ProgressReport thread isn't a SimulationWorker", () => {
  let now = 0;
  expect(
    getSimulatedLines("NEXT Next\n_PERIODIC Printed", 10n, { now: () => (now += 60000) }),
  ).toEqual([
    0,
    [
      "Progress: 199 states checked, 10 traces generated (trace length: mean=10, var(x)=0, sd=0)",
      '<<"periodic", 0>>',
      "Progress: 201 states checked, 10 traces generated (trace length: mean=10, var(x)=0, sd=0)",
      '<<"periodic", 0>>',
      "The number of states generated: 201\nSimulation using seed 4 and aril 0",
    ],
  ]);
});

it("prints the coverage with every second progress report under -coverage 2, as TLC's ProgressReport counts down", () => {
  let now = 0;
  const kinds: string[] = [];
  simulate({
    clock: { now: () => (now += 60000) },
    source: SIM,
    config: "INIT Init\nNEXT Next",
    seed: 4n,
    traceDepth: 10,
    traceCount: 20n,
    aril: 0n,
    isGenerating: false,
    scheduler: "random",
    coverage: 2,
    onPrint: () => {},
    onSimulation: (output) => {
      if (output.kind !== "message") kinds.push(output.kind);
    },
  });
  expect(kinds).toEqual(["progress", "progress", "coverage", "progress", "coverage", "summary"]);
});

const STALL =
  '---- MODULE D ----\nEXTENDS Naturals, TLC\nCONSTANT N\nVARIABLE x\nInit == x = 0\nStall == x = 0 /\\ TLCGet("stats").traces = 12 => \\A i \\in 1..N : \\A j \\in 1..N : i + j > 1\nNext == x\' = x + 1 /\\ Stall\nInv == x < 9\nView == IF x < 2 THEN x ELSE x = "s"\n====';

const getStalledLines = (config: string, options: { isDiffTrace: boolean }) => {
  let now = 0;
  const lines: string[] = [];
  const status = simulate({
    clock: { now: () => (now += 60000) },
    source: STALL,
    config: `CONSTANT N = 1\nINIT Init\nNEXT Next\nINVARIANT Inv${config}`,
    seed: 4n,
    traceDepth: 10,
    traceCount: 12n,
    aril: 0n,
    isGenerating: false,
    scheduler: "random",
    isContinued: true,
    isDiffTrace: options.isDiffTrace,
    onPrint: (text) => lines.push(text),
    onSimulation: (output) =>
      printSimulation(
        {
          isTool: false,
          isDiffTrace: options.isDiffTrace,
          version: "master",
          print: (code, level, text) =>
            lines.push(formatMessage({ isTool: false }, code, level, text)),
          printOutput: (text) => lines.push(text),
        },
        output,
        Date.now(),
      ),
  });
  return [
    status,
    lines.slice(lines.findIndex((line) => line.startsWith("Finished computing")) + 1),
  ];
};

const getStalledStates = (count: number) => [
  "Error: Invariant Inv is violated.",
  "Error: The behavior up to this point is:",
  "State 1: <Init line 5, col 9 to line 5, col 13 of module D>\nx = 0\n",
  ...Array.from(
    { length: count - 1 },
    (_value, index) =>
      `State ${index + 2}: <Next line 7, col 9 to line 7, col 27 of module D>\nx = ${index + 1}\n`,
  ),
];

it("prints the violations found before a progress report under -continue before it, as TLC's Simulator does while its worker stalls past the report", () => {
  const getViolation = (states: number) => [
    ...getStalledStates(10),
    `The number of states generated: ${states}\nSimulation using seed 4 and aril 0`,
  ];
  expect(getStalledLines("", { isDiffTrace: false })).toEqual([
    12,
    [
      ...Array.from({ length: 11 }, () => getViolation(100)).flat(),
      "Progress: 100 states checked, 12 traces generated (trace length: mean=0, var(x)=0, sd=0)",
      ...getViolation(109),
      "Progress: 109 states checked, 12 traces generated (trace length: mean=0, var(x)=0, sd=0)",
    ],
  ]);
});

it("stops at a VIEW that fails under -difftrace -continue in a violation a progress report prints, as TLC's Simulator does", () => {
  expect(getStalledLines("\nVIEW View", { isDiffTrace: true })).toEqual([
    255,
    [
      ...getStalledStates(2),
      'Error: TLC threw an unexpected exception.\nThis was probably caused by an error in the spec or model.\nSee the User Output or TLC Console for clues to what happened.\nThe exception was a java.lang.RuntimeException\n: Attempted to check equality of integer 2 with non-integer:\n"s"',
    ],
  ]);
});

const getPostconditionLines = (
  definition: string,
  config: string,
  options: { isContinued: boolean },
) => {
  const lines: string[] = [];
  const status = simulate({
    source: `---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLE x\nInit == x = 0\nNext == x' = (x + 1) % 3\nSpec == Init /\\ [][Next]_x\nInv == x # 1\n${definition}\n====`,
    config: `SPECIFICATION Spec\nINVARIANT Inv\n${config}`,
    seed: 4n,
    traceDepth: 4,
    traceCount: 2n,
    aril: 0n,
    isGenerating: false,
    scheduler: "random",
    isContinued: options.isContinued,
    onPrint: (text) => lines.push(text),
    onSimulation: (output) =>
      printSimulation(
        {
          isTool: false,
          isDiffTrace: false,
          version: "master",
          print: (code, level, text) =>
            lines.push(formatMessage({ isTool: false }, code, level, text)),
          printOutput: (text) => lines.push(text),
        },
        output,
        Date.now(),
      ),
  });
  return [
    status,
    lines.slice(lines.findIndex((line) => line.startsWith("Finished computing")) + 1),
  ];
};

const POSTCONDITION_VIOLATION = [
  "Error: Invariant Inv is violated.",
  "Error: The behavior up to this point is:",
  "State 1: <Init line 4, col 9 to line 4, col 13 of module M>\nx = 0\n",
  "State 2: <Next line 5, col 9 to line 5, col 24 of module M>\nx = 1\n",
  "The number of states generated: 3\nSimulation using seed 4 and aril 0",
];

const POSTCONDITION_FAILURES = [
  [
    "_POSSIBLE",
    "Poss == x = 9",
    "_POSSIBLE Poss",
    [
      "[Poss |-> 0]",
      "Error: The _POSSIBLE predicate Poss at line 8, col 9 to line 8, col 13 of module M was never witnessed.\nOthers may be unwitnessed too; only witnessed predicates appear with a\nnon-zero count in the record printed above.\nSee https://explain.tlapl.us/possible-conditions for additional details.",
    ],
  ],
  [
    "POSTCONDITION",
    'Post == TLCGet("stats").generated < 0',
    "POSTCONDITION Post",
    ["Error: Postcondition Post at line 8, col 9 to line 8, col 37 of module M is false."],
  ],
] satisfies [string, string, string, string[]][];

const POSTCONDITION_PROGRESS =
  "Progress: 3 states checked, 2 traces generated (trace length: mean=0, var(x)=0, sd=0)";

it.each(POSTCONDITION_FAILURES)(
  "exits with the status of a failed %s after violations under -continue, as TLC's Simulator does",
  (_title, definition, config, failure) => {
    expect(getPostconditionLines(definition, config, { isContinued: true })).toEqual([
      10,
      [...POSTCONDITION_VIOLATION, ...POSTCONDITION_VIOLATION, ...failure, POSTCONDITION_PROGRESS],
    ]);
  },
);

it.each(POSTCONDITION_FAILURES)(
  "exits with the violation's status over a failed %s without -continue, as TLC's Simulator does",
  (_title, definition, config, failure) => {
    expect(getPostconditionLines(definition, config, { isContinued: false })).toEqual([
      12,
      [...POSTCONDITION_VIOLATION, ...failure, POSTCONDITION_PROGRESS],
    ]);
  },
);

const getOverflowLines = (definitions: string, config: string) => {
  const lines: string[] = [];
  const status = simulate({
    source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\nRECURSIVE Spin(_)\nSpin(n) == IF n = -1 THEN 0 ELSE Spin(n + 1)\n${definitions}\n====`,
    config,
    seed: 4n,
    traceDepth: 12,
    traceCount: 20n,
    aril: 0n,
    isGenerating: false,
    scheduler: "random",
    onSimulation: (output) =>
      printSimulation(
        {
          isTool: false,
          isDiffTrace: false,
          version: "master",
          print: (code, level, text) =>
            lines.push(formatMessage({ isTool: false }, code, level, text)),
          printOutput: (text) => lines.push(text),
        },
        output,
        Date.now(),
      ),
  });
  return [status, lines.filter((line) => !line.startsWith("Finished computing"))];
};

const STACK_OVERFLOW =
  "Error: This was a Java StackOverflowError. It was probably the result\nof an incorrect recursive function definition that caused TLC to enter\nan infinite loop when trying to compute the function or its application\nto an element in its putative domain.";

it.each([
  ["the initial predicate", "Init == x = Spin(0)\nNext == x' = x", "INIT Init\nNEXT Next", []],
  [
    "an invariant of an initial state",
    "Init == x = 0\nNext == x' = x\nInv == Spin(x) = 0",
    "INIT Init\nNEXT Next\nINVARIANT Inv",
    ["Computed 1 initial states..."],
  ],
  [
    "a constraint on an initial state",
    "Init == x = 0\nNext == x' = x\nCon == Spin(x) = 0",
    "INIT Init\nNEXT Next\nCONSTRAINT Con",
    ["Computed 1 initial states..."],
  ],
] satisfies [string, string, string, string[]][])(
  "reports a stack overflow in %s alone, as TLC#process does once it escapes Simulator#simulate",
  (_title, definitions, config, computed) => {
    expect(getOverflowLines(definitions, config)).toEqual([255, [...computed, STACK_OVERFLOW]]);
  },
);

it("reports a stack overflow in the next-state relation with the behavior, where TLC's SimulationWorker dies and Simulator hangs", () => {
  expect(
    getOverflowLines(
      "Init == x = 0\nNext == x' = Spin(x)\nSpec == Init /\\ [][Next]_x",
      "SPECIFICATION Spec",
    ),
  ).toEqual([
    255,
    [
      "Computed 1 initial states...",
      STACK_OVERFLOW,
      "Error: The behavior up to this point is:",
      "State 1: <Init line 6, col 9 to line 6, col 13 of module M>\nx = 0\n",
      "Progress: 1 states checked, 1 traces generated (trace length: mean=0, var(x)=0, sd=0)",
    ],
  ]);
});

it("rebuilds the trace of a deep violation in one pass, as TLC's simulator does", () => {
  const lengths: number[] = [];
  simulate({
    source:
      "---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nNext == x' = x + 1\nInv == x < 150000\n====",
    config: SAFETY_CONFIG,
    seed: 4n,
    traceDepth: 150001,
    traceCount: 1n,
    aril: 0n,
    isGenerating: false,
    scheduler: "random",
    onSimulation: (output) => {
      if (output.kind === "behavior") lengths.push(output.printedStates.length);
    },
  });
  expect(lengths).toEqual([150001]);
});

// Deviation from TLC: its record holds the aril 0, so TLC ranks "0" where tla-ts ranks the aril it reports.
it("ranks the mode, seed, aril and scheduler of the config record TLC's Simulator creates", () => {
  const printed: string[] = [];
  simulate({
    source:
      '---- MODULE M ----\nEXTENDS Naturals, Sequences, TLC\nVARIABLE x\nASSUME PrintT({ToString(1 + 6), ToString(1 + 4), ToString(1 + 2)})\nASSUME PrintT({"-79925955" \\o "1", "-79925955" \\o "65342442794"})\nASSUME PrintT({"bf" \\o "x", "bf" \\o "s", "simulat" \\o "f", "simulat" \\o "e", "rando" \\o "n", "rando" \\o "m"})\nInit == x = 0 /\\ PrintT(TLCGet("config").aril)\nNext == UNCHANGED x\n====',
    config: "INIT Init\nNEXT Next",
    seed: 5n,
    traceDepth: 2,
    traceCount: 1n,
    aril: 3n,
    isGenerating: false,
    scheduler: "random",
    onPrint: (text) => printed.push(text),
    onSimulation: () => {},
  });
  expect(printed).toEqual([
    '{"5", "3", "7"}',
    '{"-799259551", "-7992595565342442794"}',
    '{"simulate", "random", "bfx", "bfs", "simulatf", "randon"}',
    '"3"',
  ]);
});

it.each([
  [
    "x = 0 /\\ \\A i \\in {1, 2, 3} : IF i = 1 THEN y = 0 ELSE {i}",
    "@!@!@STARTMSG 2247:0 @!@!@\nIn computing initial states, TLC expected a boolean expression,\nbut instead found {3}.\nline 4, col 39 to line 4, col 66 of module M\n@!@!@ENDMSG 2247 @!@!@",
  ],
  [
    "y = 0 /\\ {y} /\\ x = 0",
    "In computing initial states, TLC expected a boolean expression,\nbut instead found {0}.\nline 4, col 18 to line 4, col 20 of module M",
  ],
  [
    "y = 0 /\\ x = 0 /\\ {y}",
    "@!@!@STARTMSG 2247:0 @!@!@\nIn computing initial states, TLC expected a boolean expression,\nbut instead found {0}.\nline 4, col 27 to line 4, col 29 of module M\n@!@!@ENDMSG 2247 @!@!@",
  ],
])(
  "frames the non-boolean initial predicate %s in -tool mode only where TLC's simulator evaluates it with every variable assigned",
  (init, toolMessage) => {
    const messages: string[] = [];
    simulate({
      source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLES x, y\nInit == ${init}\nNext == UNCHANGED <<x, y>>\n====`,
      config: "INIT Init\nNEXT Next",
      seed: 0n,
      traceDepth: 2,
      traceCount: 1n,
      aril: 0n,
      isGenerating: false,
      scheduler: "random",
      onSimulation: (output) => {
        if (output.kind === "message" && output.code === 1000) messages.push(output.toolMessage);
      },
    });
    expect(messages).toEqual([
      `TLC threw an unexpected exception.\nThis was probably caused by an error in the spec or model.\nSee the User Output or TLC Console for clues to what happened.\nThe exception was a java.lang.RuntimeException\n: ${toolMessage}`,
    ]);
  },
);
