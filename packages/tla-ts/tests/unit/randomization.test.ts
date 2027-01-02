import { describe, expect, it } from "vite-plus/test";
import { check, formatValue } from "../../src";
import type { OutputLine } from "../../src/check";
import { checkFixture, checkInitAndNext } from "./check-harness";

const checkWithSeed = (name: string, seed: bigint) =>
  checkFixture("randomization", name, name, { seed });

const getSummary = async (name: string, seed: bigint) => {
  const result = await checkWithSeed(name, seed);
  return [result.status, result.generatedStates, result.distinctStates];
};

describe("random choices match TLC run with -fp 0 and the same -seed", () => {
  it("picks RandomElement in the next-state relation from the predecessor's fingerprint", async () => {
    const result = await checkWithSeed("RandomElementXandY", 8006642976694192746n);
    expect([result.status, result.generatedStates, result.distinctStates]).toEqual([
      "invariant-violation",
      3,
      3,
    ]);
    expect(result.violation?.trace.map((step) => [step.state.x, step.state.y])).toEqual([
      [0, 0],
      [1, 1],
      [0, 1],
    ]);
    expect(await getSummary("RandomElementXandY", 2n)).toEqual(["success", 3, 2]);
  });

  it.each([
    ['(-5..5) \\X (1..3) \\X {"a", "b"}', '{<<-4, 1, "b">>, <<1, 3, "b">>, <<5, 2, "b">>}'],
    [
      "[{1, 2, 3} -> -4..90000]",
      "{<<65628, 62205, 42241>>, <<67483, 21816, 13278>>, <<69337, 71431, 74320>>}",
    ],
    ["(1..0) \\X (1..3)", "{}"],
    ["[1..2 -> 5..4]", "{}"],
  ])("draws from the ranges in %s", async (set, expected) => {
    const outputs: string[] = [];
    await check({
      source: `---- MODULE M ----\nEXTENDS Integers, TLC, Randomization\nVARIABLE x\nInit == x = 0 /\\ PrintT(RandomSubset(3, ${set}))\nNext == UNCHANGED x\n====`,
      config: "INIT Init\nNEXT Next",
      seed: 1n,
      onPrint: (output) => outputs.push(output),
    });
    expect(outputs).toEqual([expected]);
  });

  it("checks the RandomElement spec from TLC's RandomElementTest", async () => {
    const result = await checkWithSeed("RandomElement", 8006803340504660123n);
    expect([result.status, result.generatedStates, result.distinctStates]).toEqual([
      "invariant-violation",
      932,
      855,
    ]);
    expect(result.violation?.trace.map((step) => step.state.x)).toEqual([
      843, 920, 483, 173, 590, 104, 785, 463, 443, 151, 767,
    ]);
  });

  it("checks the RandomSubsetNext spec from TLC's RandomSubsetNextTest", async () => {
    const result = await checkWithSeed("RandomSubsetNext", 15041980n);
    expect([result.status, result.generatedStates, result.distinctStates]).toEqual([
      "invariant-violation",
      67291,
      7729,
    ]);
    expect(result.violation?.trace.map((step) => step.state.x)).toEqual([
      23, 26, 18, 29, 189, 19, 92, 250, 41, 52, 78,
    ]);
  });

  it.each([
    [15041980n, 129202, 100000008, [113, 155, 35], [2708, 3048, 3471]],
    [918347981374n, 604, 100000000, [15, 152, 5], [86, 170, 1612]],
  ])(
    "draws the RandomSubsetATest and RandomSubsetBTest values for seed %s",
    async (seed, expectedX, expectedY, expectedP, expectedQ) => {
      const result = await checkWithSeed("RandomSubset", seed);
      expect([result.status, result.generatedStates, result.distinctStates]).toEqual([
        "invariant-violation",
        8009,
        8009,
      ]);
      const initial = result.violation?.trace[0].state;
      expect([initial?.x, initial?.y]).toEqual([expectedX, expectedY]);
      expect(
        [initial?.p, initial?.q].map((tuple) =>
          typeof tuple === "object" && tuple.kind === "Function" ? tuple.range : undefined,
        ),
      ).toEqual([expectedP, expectedQ]);
    },
  );

  it("checks the specs of TLC's RandomSubsetNextTuplesTest and RandomSubsetSetOfFcnsTest", async () => {
    expect(await getSummary("RandomSubsetNextTuples", 1n)).toEqual([
      "invariant-violation",
      5461,
      5461,
    ]);
    expect(await getSummary("RandomSubsetSetOfFcns", 1n)).toEqual(["success", 2000, 1000]);
  });

  it.each([
    [1n, ["success", 1332, 36]],
    [-2252017213236477395n, ["success", 4160, 64]],
    [8006642976694192746n, ["success", 90, 9]],
  ])(
    "evaluates a random constant definition once with seed %s, as Github648 expects",
    async (seed, summary) => {
      expect(await getSummary("Github648", seed)).toEqual(summary);
    },
  );

  const drawingChecks =
    "---- MODULE M ----\nEXTENDS Naturals, FiniteSets, Randomization, TLC\nVARIABLE x, y, n\nInit == x = 0 /\\ y = 0 /\\ n = 0\n";

  it.each([
    [4n, 5, [0, 3]],
    [7n, 3, [0, 1]],
    [11n, 6, [0, 0, 0]],
  ])(
    "draws for an invariant at a state that keeps the variables it reads with seed %s, as TLC does",
    async (seed, generated, trace) => {
      const result = await check({
        source: `${drawingChecks}Next == n < 8 /\\ n' = n + 1 /\\ x' \\in 0..3 /\\ y' = y\nInv == x \\in RandomSubset(3, 0..3)\n====`,
        config: "INIT Init\nNEXT Next\nINVARIANT Inv\nCHECK_DEADLOCK FALSE",
        seed,
      });
      expect([result.generatedStates, result.violation?.trace.map((step) => step.state.x)]).toEqual(
        [generated, trace],
      );
    },
  );

  it("draws for a constraint at a state that keeps the variables it reads, as TLC does", async () => {
    const result = await check({
      source: `${drawingChecks}Next == n < 6 /\\ n' = n + 1 /\\ x' \\in 0..3 /\\ y' \\in 0..1\nC == x \\in RandomSubset(2, 0..3)\n====`,
      config: "INIT Init\nNEXT Next\nCONSTRAINT C\nCHECK_DEADLOCK FALSE",
      seed: 11n,
    });
    expect([result.generatedStates, result.distinctStates, result.depth]).toEqual([273, 42, 7]);
  });

  it("reseeds from the tokens TLC interns model values with", async () => {
    const result = await checkWithSeed("RandomModelValue", 1n);
    expect(result.violation?.trace.map((step) => formatValue(step.state.owner))).toEqual([
      "p1",
      "p3",
      "p2",
      "p1",
      "p1",
      "p2",
      "p3",
    ]);
  });

  it("draws again each time an operator with parameters calls RandomElement", async () => {
    const result = await checkWithSeed("RandomOperator", 1n);
    expect(result.violation?.trace.map((step) => step.state.alpha)).toEqual([
      0, 80, 94, 100, 32, 12, 34,
    ]);
  });

  it("draws again at each reference to a LET definition in an action", async () => {
    const result = await checkWithSeed("RandomLet", 1n);
    expect(result.violation?.trace.map((step) => step.state.alpha)).toEqual([
      0, 100, 77, 50, 66, 68, 12,
    ]);
  });

  it("draws again at each reference to a LET definition of an initial predicate that TLC takes from the spec", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLES x, y\nInit == LET r == RandomElement(1..1000) IN x = r /\\ y = r\nSpec == Init /\\ [][UNCHANGED <<x, y>>]_<<x, y>>\nInv == x = 0\n====",
      config: "SPECIFICATION Spec\nINVARIANT Inv",
      seed: 4n,
    });
    expect(result.violation?.trace.map((step) => [step.state.x, step.state.y])).toEqual([
      [731, 919],
    ]);
  });

  it("draws again at each reference to a LET definition of an action as it rebuilds a trace", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLES x, n\nInit == x = 0 /\\ n = 0\nA == LET r == RandomElement(1..1000) IN n' = n + 1 /\\ x' = r + r\nNext == A\nInv == n < 2\n====",
      config: "INIT Init\nNEXT Next\nINVARIANT Inv",
      seed: 4n,
    });
    expect(result.violation?.trace.map((step) => [step.label, step.state.x])).toEqual([
      [undefined, 0],
      ["A line 5, col 41 to line 5, col 64 of module M", 1655],
      ["A line 5, col 41 to line 5, col 64 of module M", 763],
    ]);
  });

  // Deviation from TLC: TLC draws on from where the search stopped, finds no step and throws a NullPointerException.
  it("draws again from the seed of the state it found the error in as it rebuilds the step", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLE x\nInit == x = 0\nA == x' = RandomElement(1..1000)\nB == x' = RandomElement(1..1000)\nNext == A \\/ B\nInv == x = 0\n====",
      config: "INIT Init\nNEXT Next\nINVARIANT Inv",
      seed: 4n,
    });
    expect(result.violation?.trace.map((step) => [step.label, step.state.x])).toEqual([
      [undefined, 0],
      ["A line 5, col 6 to line 5, col 32 of module M", 773],
    ]);
  });

  it("replays a failed step with the generator the initial states drew from, as TLC's main thread does", async () => {
    const printed: string[] = [];
    const result = await check({
      source:
        '---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLE x, y\nInit == LET r == RandomElement(1..1000) IN PrintT(<<"I", r>>) /\\ x = r /\\ y = 0\nNext == LET r == RandomElement(1..1000) IN PrintT(<<"N", r>>) /\\ x\' = r /\\ Init\' .. y + 1\n====',
      config: "INIT Init\nNEXT Next",
      seed: 4n,
      onPrint: (text) => printed.push(text),
    });
    expect([printed, result.failure?.traceOutput, result.failure?.trailingOutput]).toEqual([
      ['<<"I", 731>>', '<<"N", 955>>', '<<"I", 601>>'],
      ['<<"I", 201>>'],
      ['<<"N", 919>>', '<<"I", 79>>'],
    ]);
  });

  it("leaves the generator where a missed step rebuild left it, so the rebuild for the postcondition draws on as TLC's does", async () => {
    const outputs: string[] = [];
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLE x\nInit == x = 0\nA == RandomElement(1..1000) = 773 /\\ x' = 1\nB == PrintT(<<\"B\", RandomElement(1..1000)>>) /\\ x' = 2\nNext == A \\/ B\nInv == x = 0\n====",
      config: "INIT Init\nNEXT Next\nINVARIANT Inv",
      seed: 4n,
      onPrint: (line) => outputs.push(line),
    });
    expect([
      outputs,
      result.violation?.trace.map((step) => step.output ?? []),
      result.violation?.traceOutput,
    ]).toEqual([[], [[], ['<<"B", 273>>']], ['<<"B", 26>>']]);
  });

  it("evaluates the ALIAS of a step it missed apart from the generator, which TLC never reaches, so the rebuild for the postcondition draws on as TLC's does", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLE x\nInit == x = 0\nA == RandomElement(1..1000) = 773 /\\ x' = 1\nB == PrintT(<<\"B\", RandomElement(1..1000)>>) /\\ x' = 2\nNext == A \\/ B\nInv == x = 0\nAlias == [x |-> x, r |-> RandomElement(1..1000)]\n====",
      config: "INIT Init\nNEXT Next\nINVARIANT Inv\nALIAS Alias",
      seed: 4n,
      onPrint: () => {},
    });
    expect([
      result.violation?.trace[0].state.r,
      result.violation?.trace.map((step) => step.output ?? []),
      result.violation?.traceOutput,
    ]).toEqual([379, [[], ['<<"B", 769>>']], ['<<"B", 252>>']]);
  });

  it("draws on from where the search stopped as it rebuilds a step from an initial state, as TLC's TLCStateRandom does", async () => {
    const outputs: string[] = [];
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLE x\nInit == x = 0\nA == PrintT(RandomElement(1..1000)) /\\ x' = 1\nNext == A\nInv == x = 0\n====",
      config: "INIT Init\nNEXT Next\nINVARIANT Inv",
      seed: 4n,
      onPrint: (line) => outputs.push(line),
    });
    expect([
      outputs,
      result.violation?.trace.map((step) => step.output ?? []),
      result.violation?.traceOutput,
    ]).toEqual([["773"], [[], ["379"]], ["273"]]);
  });

  it("draws on from where the search stopped as it rebuilds the last step after a rebuilt step that draws nothing, as TLC's TLCStateRandom does", async () => {
    const outputs: string[] = [];
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLES x, n\nInit == x = 0 /\\ n = 0\nA == n = 0 /\\ n' = 1 /\\ UNCHANGED x\nB == n = 1 /\\ PrintT(RandomElement(1..1000)) /\\ n' = 2 /\\ UNCHANGED x\nNext == A \\/ B\nInv == n < 2\n====",
      config: "INIT Init\nNEXT Next\nINVARIANT Inv",
      seed: 4n,
      onPrint: (line) => outputs.push(line),
    });
    expect([
      outputs,
      result.violation?.trace.map((step) => step.output ?? []),
      result.violation?.traceOutput,
    ]).toEqual([["811"], [[], [], ["861"]], ["56"]]);
  });

  it("rebuilds the prefix of a trace with a random of its own, as TLC's ConcurrentTLCTrace#getTrace does, so the last step draws on", async () => {
    const outputs: string[] = [];
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLE n\nInit == n = 0\nA == n = 0 /\\ PrintT(<<\"A\", RandomElement(1..1000)>>) /\\ n' = 1\nC == n = 1 /\\ n' = 2\nB == n = 2 /\\ PrintT(RandomElement(1..1000)) /\\ n' = 3\nNext == A \\/ C \\/ B\nInv == n < 3\n====",
      config: "INIT Init\nNEXT Next\nINVARIANT Inv",
      seed: 4n,
      onPrint: (line) => outputs.push(line),
    });
    expect([
      outputs,
      result.violation?.trace.map((step) => step.output ?? []),
      result.violation?.traceOutput,
    ]).toEqual([
      ['<<"A", 773>>', "203"],
      [['<<"A", 773>>'], [], [], ["451"]],
      ['<<"A", 773>>', "567"],
    ]);
  });

  it("evaluates the ALIAS of each state of a trace on a state object of its own, as TLC's TLCTrace#printTrace does", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLES x, n\nInit == x = 0 /\\ n = 0\nA == n = 0 /\\ n' = 1 /\\ UNCHANGED x\nB == n = 1 /\\ PrintT(RandomElement(1..1000)) /\\ n' = 2 /\\ UNCHANGED x\nNext == A \\/ B\nInv == n < 2\nAlias == [n |-> n, x |-> x, r |-> RandomElement(1..1000)]\n====",
      config: "INIT Init\nNEXT Next\nINVARIANT Inv\nALIAS Alias",
      seed: 4n,
      onPrint: () => {},
    });
    expect([
      result.violation?.trace.map((step) => [step.state.r, step.output ?? []]),
      result.violation?.traceOutput,
    ]).toEqual([
      [
        [794, []],
        [811, []],
        [59, ["811"]],
      ],
      ["811"],
    ]);
  });

  it.each([
    [
      "an invariant",
      "---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLES x, n\nInit == x = 0 /\\ n = 0\nA == n = 0 /\\ PrintT(<<\"A\", RandomElement(1..1000)>>) /\\ n' = 1 /\\ UNCHANGED x\nB == n = 1 /\\ PrintT(RandomElement(1..1000)) /\\ n' = 2 /\\ UNCHANGED x\nNext == A \\/ B\nInv == n < 2\nAlias == [n |-> n, r |-> RandomElement(1..1000)]\n====",
      "INIT Init\nNEXT Next\nINVARIANT Inv\nALIAS Alias",
      [
        [794, []],
        [811, ['<<"A", 861>>']],
        [59, ["811"]],
      ],
      ['<<"A", 794>>', "811"],
    ],
    [
      "a deadlock",
      '---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLE n\nInit == n = 0\nA == n < 2 /\\ PrintT(<<"A", RandomElement(1..1000)>>) /\\ n\' = n + 1\nNext == A\nAlias == [n |-> n, r |-> RandomElement(1..1000)]\n====',
      "INIT Init\nNEXT Next\nALIAS Alias",
      [
        [773, ['<<"A", 773>>']],
        [484, []],
        [203, ['<<"A", 436>>']],
      ],
      ['<<"A", 773>>', '<<"A", 484>>'],
    ],
  ])(
    "draws on from the ALIAS of the state it rebuilds the first printed step from, as TLC's TLCTrace#printTrace does for %s",
    async (_kind, source, config, steps, traceOutput) => {
      const result = await check({ source, config, seed: 4n, onPrint: () => {} });
      expect([
        result.violation?.trace.map((step) => [step.state.r, step.output ?? []]),
        result.violation?.traceOutput,
      ]).toEqual([steps, traceOutput]);
    },
  );

  // Deviation from TLC: TLC draws on from where the search stopped, misses the last step and reports a bug(5).
  it("draws again from the seed of the state it found the error in once drawing on misses the last step after a rebuilt step", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLES x, n\nInit == x = 0 /\\ n = 0\nA == n = 0 /\\ n' = 1 /\\ UNCHANGED x\nB == n = 1 /\\ RandomElement(1..1000) = 811 /\\ n' = 2 /\\ UNCHANGED x\nNext == A \\/ B\nInv == n < 2\n====",
      config: "INIT Init\nNEXT Next\nINVARIANT Inv",
      seed: 4n,
    });
    expect(result.violation?.trace.map((step) => [step.label, step.state.n])).toEqual([
      [undefined, 0],
      ["A line 5, col 6 to line 5, col 35 of module M", 1],
      ["B line 6, col 6 to line 6, col 67 of module M", 2],
    ]);
  });

  // Deviation from TLC: TLC draws on from the ALIAS of the state before the step, misses the step and reports a bug(4).
  it("draws again from the seed of the state before a step once drawing on from its ALIAS misses the step", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLES x, n\nInit == x = 0 /\\ n = 0\nA == n = 0 /\\ n' = 1 /\\ UNCHANGED x\nB == n = 1 /\\ RandomElement(1..1000) = 811 /\\ n' = 2 /\\ UNCHANGED x\nC == n = 2 /\\ n' = 3 /\\ UNCHANGED x\nNext == A \\/ B \\/ C\nInv == n < 3\nAlias == [n |-> n, r |-> RandomElement(1..1000)]\n====",
      config: "INIT Init\nNEXT Next\nINVARIANT Inv\nALIAS Alias",
      seed: 4n,
    });
    expect(result.violation?.trace.map((step) => [step.label, step.state.n])).toEqual([
      [undefined, 0],
      ["A line 5, col 6 to line 5, col 35 of module M", 1],
      ["B line 6, col 6 to line 6, col 67 of module M", 2],
      ["C line 7, col 6 to line 7, col 35 of module M", 3],
    ]);
  });

  // Deviation from TLC: TLC draws on from where printing the trace stopped, misses the last step, evaluates B and skips the postcondition.
  it("draws again from the seed of the state it found the error in once the rebuild for the postcondition misses the step", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Integers, FiniteSets, TLC, TLCExt\nVARIABLES x, n\nInit == x = 0 /\\ n = 0\nA == n' = n + 1 /\\ x' = RandomElement(1..1000)\nB == PrintT(<<\"B\", n>>) /\\ FALSE\nNext == A \\/ B\nInv == n < 2\nPost == PrintT(Cardinality(CounterExample.state))\n====",
      config: "INIT Init\nNEXT Next\nINVARIANT Inv\nPOSTCONDITION Post",
      seed: 4n,
      onPrint: () => {},
    });
    expect([result.violation?.traceOutput, result.violation?.postconditionOutput]).toEqual([
      ['<<"B", 1>>'],
      ["3"],
    ]);
  });

  it.each([
    ["an ALIAS", '\nAlias == [x |-> x, p |-> PrintT(<<"alias", x>>)]', "\nALIAS Alias"],
    ["no ALIAS", "", ""],
  ])(
    "stops the rebuild for the postcondition at a step it draws on and misses, as TLC's Worker#doPostCondition does with no postcondition to check, for %s",
    async (_name, aliasSource, aliasConfig) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLE x\nInit == x = 0\nA == PrintT("A") /\\ RandomElement(1..1000) = 773 /\\ x' = 1\nB == PrintT(<<"B", RandomElement(1..1000)>>) /\\ x' = 2\nNext == A \\/ B\nInv == x = 0${aliasSource}\n====`,
        config: `INIT Init\nNEXT Next\nINVARIANT Inv${aliasConfig}`,
        seed: 4n,
        onPrint: () => {},
      });
      expect(result.violation?.traceOutput).toEqual(['"A"', '<<"B", 26>>']);
    },
  );

  it.each([
    [
      "at an initial state",
      "EXTENDS Integers, Sequences, TLC\nVARIABLE x\nInit == x = <<>>\nA == x' = Tail(x)\nB == PrintT(<<\"B\", RandomElement(1..1000)>>) /\\ RandomElement(0..2) # 0 /\\ x' = Append(x, x[1])\nNext == A \\/ B\nSpec == Init /\\ [][Next]_x /\\ WF_x(B)\nProp == []<>(Len(x) < 3)",
      ['<<"B", 731>>', '<<"B", 919>>'],
      255,
    ],
    [
      "after it finds a successor",
      "EXTENDS Integers, TLC\nVARIABLE x\nInit == x = 0\nA == PrintT(<<\"A\", x, RandomElement(1..1000)>>) /\\ x > 0 /\\ RandomElement(0..2) # 0 /\\ x' = CHOOSE y \\in {} : TRUE\nB == x < 2 /\\ x' = x + 1\nNext == B \\/ A\nSpec == Init /\\ [][Next]_x /\\ WF_x(A)\nProp == []<>(x < 3)",
      ['<<"A", 1, 773>>', '<<"A", 1, 273>>'],
      255,
    ],
    [
      "before it finds a successor",
      "EXTENDS Integers, TLC\nVARIABLE x\nInit == x = 0\nA == x = 1 /\\ x' = CHOOSE y \\in {} : TRUE\nB == PrintT(<<\"B\", x, RandomElement(1..1000)>>) /\\ x < 2 /\\ x' = x + 1\nNext == A \\/ B\nSpec == Init /\\ [][Next]_x /\\ WF_x(B)\nProp == []<>(x < 3)",
      ['<<"B", 0, 773>>', '<<"B", 1, 379>>'],
      75,
    ],
  ])(
    "checks liveness after an action fails %s with the generator of the state TLC's error trace leaves current",
    async (_name, definitions, output, exitCode) => {
      const result = await check({
        source: `---- MODULE M ----\n${definitions}\n====`,
        config: "SPECIFICATION Spec\nPROPERTY Prop",
        seed: 4n,
        onPrint: () => {},
      });
      expect([
        [...(result.failure?.traceOutput ?? []), ...(result.failure?.trailingOutput ?? [])],
        result.failure?.exitCode,
      ]).toEqual([output, exitCode]);
    },
  );

  it("goes on drawing for the last state whose ALIAS a trace evaluated under -continue, as TLC's Tool#evalAlias leaves it current", async () => {
    const events: unknown[] = [];
    await check({
      source:
        "---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLE x\nInit == x = 0\nA == x' = 1\nB == PrintT(<<\"B\", RandomElement(1..1000)>>) /\\ x' = 2\nNext == A \\/ B\nInv == x = 0\nAlias == [x |-> x, r |-> RandomElement(1..1000)]\n====",
      config: "INIT Init\nNEXT Next\nINVARIANT Inv\nALIAS Alias",
      seed: 4n,
      isContinued: true,
      onPrint: (text) => events.push(text),
      onProgress: (progress) => {
        if (progress.kind !== "violation") return;
        events.push(progress.violation.trace.map((step) => [step.state.r, step.output ?? []]));
      },
    });
    expect(events).toEqual([
      [
        [773, []],
        [484, []],
      ],
      '<<"B", 436>>',
      [
        [773, []],
        [203, ['<<"B", 379>>']],
      ],
      '<<"B", 484>>',
      '<<"B", 203>>',
    ]);
  });

  it.each([
    [
      "a successor a CONSTRAINT leaves out",
      "Init == n = 0 /\\ x = 0\nA == n < 3 /\\ PrintT(<<\"A\", RandomElement(1..1000)>>) /\\ n' = n + 1 /\\ x' = RandomElement(0..3)\nNext == A\nInv == n < 2\nConstraint == n < 2",
      "INIT Init\nNEXT Next\nINVARIANT Inv\nCONSTRAINT Constraint",
      ['<<"A", 794>>', '<<"A", 506>>'],
    ],
    [
      "a successor the search has seen",
      "vars == <<n, x>>\nInit == n = 0 /\\ x = 0\nA == PrintT(<<\"A\", RandomElement(1..1000)>>) /\\ n' = (n + 1) % 3 /\\ x' = IF n = 2 THEN 0 ELSE RandomElement(0..3)\nNext == A\nAct == [][~(n = 2 /\\ n' = 0)]_vars\nSpec == Init /\\ [][Next]_vars",
      "SPECIFICATION Spec\nPROPERTY Act",
      ['<<"A", 794>>', '<<"A", 506>>', '<<"A", 722>>'],
    ],
  ])(
    "rebuilds the state before %s from a rebuilt state for the postcondition, so it draws the last step again from its seed, as TLC's Worker#doPostCondition does",
    async (_name, definitions, config, traceOutput) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLES n, x\n${definitions}\n====`,
        config,
        seed: 4n,
        onPrint: () => {},
      });
      expect(result.violation?.traceOutput).toEqual(traceOutput);
    },
  );

  it.each([
    ["no ALIAS", "", "", ['<<"I", 865>>', '<<"A", 74>>']],
    [
      "an ALIAS",
      "\nAlias == [n |-> n, x |-> x, r |-> RandomElement(1..1000)]",
      "\nALIAS Alias",
      ['<<"I", 861>>', '<<"A", 794>>'],
    ],
  ])(
    "draws the initial state before a successor a CONSTRAINT leaves out from the state printing the trace left current, as TLC's Worker#doPostCondition does, with %s",
    async (_name, aliasSource, aliasConfig, traceOutput) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLES n, x\nInit == n = 0 /\\ x = 0 /\\ PrintT(<<"I", RandomElement(1..1000)>>)\nA == PrintT(<<"A", RandomElement(1..1000)>>) /\\ n' = n + 1 /\\ x' = x\nNext == A\nInv == n < 1\nConstraint == n < 1${aliasSource}\n====`,
        config: `INIT Init\nNEXT Next\nINVARIANT Inv\nCONSTRAINT Constraint${aliasConfig}`,
        seed: 4n,
        onPrint: () => {},
      });
      expect(result.violation?.traceOutput).toEqual(traceOutput);
    },
  );

  it.each([
    [
      "an ALIAS that draws nothing",
      "Init == n = 0 /\\ x = 0\nA == PrintT(<<\"A\", RandomElement(1..1000)>>) /\\ n' = n + 1 /\\ x' = x\nInv == n < 2\nAlias == [n |-> n, x |-> x]",
      ['<<"A", 794>>', '<<"A", 811>>'],
    ],
    [
      "an ALIAS whose last step printing the trace misses",
      'Init == n = 0 /\\ x = 0 /\\ PrintT(<<"I", RandomElement(1..1000)>>)\nA == PrintT(<<"A", RandomElement(1..1000)>>) /\\ n\' = n + 1 /\\ x\' = RandomElement(0..3)\nInv == n < 1\nAlias == [n |-> n, x |-> x, r |-> RandomElement(1..1000)]',
      ['<<"I", 794>>', '<<"A", 607>>'],
    ],
  ])(
    "seeds the rebuild for the postcondition for the state printing the trace left current, as TLC's RandomEnumerableValues does, with %s",
    async (_name, definitions, traceOutput) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLES n, x\n${definitions}\nNext == A\n====`,
        config: "INIT Init\nNEXT Next\nINVARIANT Inv\nALIAS Alias",
        seed: 4n,
        onPrint: () => {},
      });
      expect(result.violation?.traceOutput).toEqual(traceOutput);
    },
  );

  it.each([
    [
      "an action that always draws",
      "A == PrintT(<<\"A\", RandomElement(1..1000)>>) /\\ n' = n + 1 /\\ x' = RandomElement(0..3)\nInv == n < 3",
      "",
      [
        ['<<"view", 0, 0>>', '<<"view", 0, 0>>', '<<"A", 915>>', '<<"view", 1, 1>>'],
        [
          '<<"view", 0, 0>>',
          '<<"view", 0, 0>>',
          '<<"A", 915>>',
          '<<"view", 1, 1>>',
          '<<"view", 1, 1>>',
          '<<"A", 464>>',
          '<<"view", 2, 3>>',
          '<<"A", 314>>',
        ],
      ],
    ],
    [
      "a deadlock",
      "A == n < 3 /\\ PrintT(<<\"A\", RandomElement(1..1000)>>) /\\ n' = n + 1 /\\ x' = RandomElement(0..3)\nInv == TRUE",
      "",
      [
        [
          '<<"view", 0, 0>>',
          '<<"view", 0, 0>>',
          '<<"A", 915>>',
          '<<"view", 1, 1>>',
          '<<"view", 1, 1>>',
          '<<"A", 464>>',
          '<<"view", 2, 3>>',
        ],
        [
          '<<"view", 0, 0>>',
          '<<"view", 0, 0>>',
          '<<"A", 915>>',
          '<<"view", 1, 1>>',
          '<<"view", 1, 1>>',
          '<<"A", 464>>',
          '<<"view", 2, 3>>',
          '<<"view", 2, 3>>',
          '<<"A", 643>>',
        ],
      ],
    ],
    [
      "an action that draws only from the initial state, and an ALIAS",
      "A == PrintT(<<\"A\", IF n = 0 THEN RandomElement(1..1000) ELSE 0>>) /\\ n' = n + 1 /\\ x' = (x + 1) % 4\nInv == n < 4\nAlias == [n |-> n, x |-> x, r |-> RandomElement(1..1000)]",
      "\nALIAS Alias",
      [
        [
          '<<"view", 0, 0>>',
          '<<"view", 0, 0>>',
          '<<"A", 915>>',
          '<<"view", 1, 1>>',
          '<<"A", 0>>',
          '<<"view", 2, 2>>',
          '<<"view", 1, 1>>',
        ],
        [
          '<<"view", 0, 0>>',
          '<<"view", 0, 0>>',
          '<<"A", 915>>',
          '<<"view", 1, 1>>',
          '<<"A", 0>>',
          '<<"view", 2, 2>>',
          '<<"A", 0>>',
          '<<"view", 3, 3>>',
          '<<"view", 2, 2>>',
          '<<"A", 0>>',
          '<<"view", 0, 0>>',
          '<<"view", 1, 1>>',
          '<<"view", 2, 2>>',
          '<<"view", 3, 3>>',
          '<<"view", 4, 0>>',
        ],
      ],
    ],
    [
      "a CONSTRAINT that draws",
      "A == n' = n + 1 /\\ x' = x\nInv == n < 3\nConstraint == n + RandomElement(0..2) < 10",
      "\nCONSTRAINT Constraint",
      [
        ['<<"view", 0, 0>>', '<<"view", 1, 0>>', '<<"view", 0, 0>>'],
        ['<<"view", 0, 0>>', '<<"view", 1, 0>>', '<<"view", 2, 0>>', '<<"view", 1, 0>>'],
      ],
    ],
  ])(
    "evaluates the VIEW as a rebuilt trace's generator reseeds only for a state object it didn't last draw for, as TLC's RandomEnumerableValues does, for %s",
    async (_name, definitions, extraConfig, outputs) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLES n, x\nInit == n = 0 /\\ x = 0\n${definitions}\nNext == A\nView == IF PrintT(<<"view", n, x>>) THEN <<n, x>> ELSE <<>>\n====`,
        config: `INIT Init\nNEXT Next\nINVARIANT Inv\nVIEW View${extraConfig}`,
        seed: 4n,
        onPrint: () => {},
      });
      expect([result.violation?.trace[0].output, result.violation?.traceOutput]).toEqual(outputs);
    },
  );

  // Deviation from TLC: TLC misses the initial state, skips the rest of the rebuild and skips the postcondition.
  it("rebuilds the trace and checks the postcondition once the rebuild for it draws a different random initial state", async () => {
    const result = await check({
      source:
        '---- MODULE M ----\nEXTENDS Naturals, TLC, TLCExt\nVARIABLE x\nInit == x = RandomElement(1..1000) /\\ PrintT(x)\nNext == x\' = x + 1 /\\ PrintT(<<"next", x>>)\nInv == x < 734\nPost == PrintT(DOMAIN CounterExample)\n====',
      config: "INIT Init\nNEXT Next\nINVARIANT Inv\nPOSTCONDITION Post",
      seed: 4n,
      onPrint: () => {},
    });
    expect([result.violation?.traceOutput, result.violation?.postconditionOutput]).toEqual([
      ["493", '<<"next", 731>>', '<<"next", 732>>', '<<"next", 733>>'],
      ['{"action", "state"}'],
    ]);
  });

  it.each([
    [
      "an invariant",
      "Next == x' = x + 1\nInv == x < 734",
      "INIT Init\nNEXT Next\nINVARIANT Inv",
      "invariant-violation",
      ["493"],
    ],
    [
      "an invariant with a VIEW",
      "Next == x' = x + 1\nInv == x < 734\nV == x",
      "INIT Init\nNEXT Next\nINVARIANT Inv\nVIEW V",
      "invariant-violation",
      ["493"],
    ],
    [
      "an action property",
      "Next == x' = x + 1\nAct == [][x' < 734]_x",
      "INIT Init\nNEXT Next\nPROPERTY Act",
      "liveness-violation",
      ["493"],
    ],
    ["a deadlock", "Next == x < 734 /\\ x' = x + 1", "INIT Init\nNEXT Next", "deadlock", ["493"]],
    [
      "a deadlock with an ALIAS",
      "Next == x < 734 /\\ x' = x + 1\nA == [x |-> x]",
      "INIT Init\nNEXT Next\nALIAS A",
      "deadlock",
      ["984"],
    ],
    [
      "a temporal property",
      "Next == x < 734 /\\ x' = x + 1\nSpec == Init /\\ [][Next]_x\nProp == <>(x > 2000)",
      "SPECIFICATION Spec\nPROPERTY Prop\nCHECK_DEADLOCK FALSE",
      "liveness-violation",
      [],
    ],
  ])(
    "draws for a random initial state with no state current as it prints the trace of %s, then from the state it last rebuilt or aliased, as TLC does",
    async (_title, definitions, config, status, traceOutput) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLE x\nInit == x = RandomElement(1..1000) /\\ PrintT(x)\n${definitions}\n====`,
        config,
        seed: 4n,
        onPrint: () => {},
      });
      expect([
        result.status,
        result.violation?.trace[0].output,
        result.violation?.traceOutput,
      ]).toEqual([status, ["731"], traceOutput]);
    },
  );

  it.each([
    ["an invariant two steps in", "n < 5", "Inv == n < 2", "INVARIANT Inv", ["147"]],
    ["an invariant one step in", "n < 5", "Inv == n < 1", "INVARIANT Inv", ["441"]],
    ["a deadlock", "n < 1", "", "", ["441"]],
    ["an action property", "n < 5", "Act == [][n' < 1]_<<n, s>>", "PROPERTY Act", ["441"]],
    [
      "an invariant with an ALIAS",
      "n < 5",
      'Inv == n < 1\nAl == [n |-> n, s |-> s, p |-> PrintT(<<"alias", n>>)]',
      "INVARIANT Inv\nALIAS Al",
      ["147"],
    ],
    [
      "an invariant of a successor outside the constraint",
      "n < 5",
      "Inv == n < 2\nBound == n < 2",
      "INVARIANT Inv\nCONSTRAINT Bound",
      ["147"],
    ],
    [
      "an invariant of an initial state's successor outside the constraint, with an ALIAS",
      "n < 5",
      'Inv == n < 1\nBound == n < 1\nAl == [n |-> n, s |-> s, p |-> PrintT(<<"alias", n>>)]',
      "INVARIANT Inv\nCONSTRAINT Bound\nALIAS Al",
      ["147", '<<"next", 0>>'],
    ],
  ])(
    "rebuilds no step after a random initial state it draws again and misses for the postcondition of %s, as TLC's getTrace stops at the missing state",
    async (_title, guard, definitions, config, traceOutput) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLES n, s\nInit == n = 0 /\\ s = RandomElement(1..1000) /\\ PrintT(s)\nNext == ${guard} /\\ n' = n + 1 /\\ s' = s /\\ PrintT(<<"next", n>>)\n${definitions}\n====`,
        config: `INIT Init\nNEXT Next\n${config}`,
        seed: 4n,
        onPrint: () => {},
      });
      expect(result.violation?.traceOutput).toEqual(traceOutput);
    },
  );

  it.each([
    ["FALSE", "731"],
    ["RandomElement(1..2) = 3", "882"],
  ])(
    "draws for a random initial state that deadlocks on from the worker's random as it rebuilds the state for the postcondition, as TLC does after Next == %s",
    async (condition, traceOutput) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLE x\nInit == x = RandomElement(1..1000) /\\ PrintT(x)\nNext == ${condition} /\\ x' = x\n====`,
        config: "INIT Init\nNEXT Next",
        seed: 4n,
        onPrint: () => {},
      });
      expect([result.status, result.violation?.traceOutput]).toEqual(["deadlock", [traceOutput]]);
    },
  );

  it("draws for a random initial state from the state it expands as it prints the trace under -continue, as TLC does", async () => {
    const outputs: OutputLine[][] = [];
    await check({
      source:
        "---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLE x\nInit == x = RandomElement(1..1000) /\\ PrintT(x)\nNext == x < 736 /\\ x' = x + 1\nInv == x < 734\n====",
      config: "INIT Init\nNEXT Next\nINVARIANT Inv\nCHECK_DEADLOCK FALSE",
      seed: 4n,
      isContinued: true,
      onPrint: () => {},
      onProgress: (progress) => {
        if (progress.kind === "violation") outputs.push(progress.violation.trace[0].output ?? []);
      },
    });
    expect(outputs[0]).toEqual(["493"]);
  });

  it("evaluates the VIEW as the generators of a trace under -continue reseed from the state it expands, as TLC's ConcurrentTLCTrace#getTrace does", async () => {
    const outputs: (OutputLine[] | undefined)[][] = [];
    await check({
      source:
        '---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLE x\nInit == x = 0\nNext == x < 3 /\\ x\' = x + 1\nInv == x < 2\nView == IF PrintT(<<"view", x>>) THEN x ELSE 0\n====',
      config: "INIT Init\nNEXT Next\nINVARIANT Inv\nVIEW View\nCHECK_DEADLOCK FALSE",
      seed: 4n,
      isContinued: true,
      onPrint: () => {},
      onProgress: (progress) => {
        if (progress.kind === "violation") {
          outputs.push(progress.violation.trace.map((step) => step.output));
        }
      },
    });
    expect(outputs).toEqual([
      [['<<"view", 1>>', '<<"view", 0>>', '<<"view", 1>>'], ['<<"view", 1>>', '<<"view", 1>>'], []],
      [
        ['<<"view", 2>>', '<<"view", 0>>', '<<"view", 1>>', '<<"view", 0>>'],
        [],
        ['<<"view", 2>>', '<<"view", 2>>'],
        [],
      ],
    ]);
  });

  it.each([
    ["{{1}, {2, 3}, {4}, {5}}", "0", "the set {2, 3} with the value:\n0"],
    ["{9, 3, 7, 1, 5, 8}", "{}", "integer 5 with non-integer:\n{}"],
    ["(1..4) \\X (1..5)", "{}", "the function <<4, 2>> with the value:\n{}"],
    ["1..1000", "{}", "integer 673 with non-integer:\n{}"],
  ])(
    "searches RandomSubset(4, %s) in the order it drew, as TLC's unsorted SetEnumValue does",
    async (set, probe, message) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals, Randomization\nVARIABLE x\nInit == x = 0 /\\ ${probe} \\in RandomSubset(4, ${set})\nNext == UNCHANGED x\n====`,
        config: "INIT Init\nNEXT Next",
        seed: 5n,
      });
      expect(result.failure?.message).toBe(`Attempted to check equality of ${message}`);
    },
  );

  it.each([
    ["RandomSetOfSubsets(4, 2, 1..6)", 5n, "{1, 4, 5}"],
    ["RandomSetOfSubsets(4, 2, 1..6)", 13n, "{3, 5, 6}"],
    ["RandomSetOfSubsets(40, 3, 1..8)", 9n, "{2, 5, 8}"],
  ])(
    "searches %s with seed %s in the order of TLC's HashSet of subsets",
    async (expression, seed, first) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals, Randomization\nVARIABLE x\nInit == x = 0 /\\ 0 \\in ${expression}\nNext == UNCHANGED x\n====`,
        config: "INIT Init\nNEXT Next",
        seed,
      });
      expect(result.failure?.message).toBe(
        `Attempted to check equality of the set ${first} with the value:\n0`,
      );
    },
  );

  it("draws once for a constant TLCEval in the next-state relation", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLE x, n\nInit == x = 0 /\\ n = 0\nNext == n < 3 /\\ n' = n + 1 /\\ x' = TLCEval(RandomElement(1..1000))\n====",
      config: "INIT Init\nNEXT Next",
      seed: 4n,
    });
    expect(result.violation?.trace.map((step) => step.state.x)).toEqual([0, 794, 794, 794]);
  });

  it.each([
    [
      "Next == \\E v \\in RandomSubset(1, 10..19) : y' = v % 4 /\\ PrintT(<<y, v>>)",
      ["<<0, 19>>", "<<1, 19>>", "<<2, 19>>", "<<3, 19>>"],
    ],
    [
      "A(v) == y' = v % 4 /\\ PrintT(<<y, v>>)\nNext == A(RandomElement(10..19))",
      ["<<0, 17>>", "<<1, 17>>", "<<2, 17>>", "<<3, 17>>"],
    ],
    ['Next == \\E v \\in (IF PrintT("domain") THEN 0..1 ELSE {}) : y\' = v', ['"domain"']],
  ])(
    "evaluates the bound or argument TLC splits the next-state relation on once: %s",
    async (next, outputs) => {
      const printed: string[] = [];
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals, TLC, Randomization\nVARIABLE y\nInit == y \\in 0..3\n${next}\n====`,
        config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
        seed: 4n,
        onPrint: (line) => printed.push(line),
      });
      expect([result.status, printed]).toEqual(["success", outputs]);
    },
  );

  it("draws again from the seed of each state it rebuilds for a lasso, as TLC does", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Integers, TLC\nCONSTANTS Proc\nVARIABLES y\nA0(p) == y' = RandomElement(0..2)\nNext == \\E p \\in Proc : A0(p)\nSpec == y = 0 /\\ [][Next]_y\nProp == <>(y = 5)\n====",
      config: "CONSTANT Proc = {p1, p2}\nSPECIFICATION Spec\nPROPERTY Prop",
      seed: 4n,
    });
    expect([
      result.status,
      result.violation?.trace.map((step) => [step.label, step.state.y]),
      result.violation?.loopStart,
    ]).toEqual([
      "liveness-violation",
      [
        [undefined, 0],
        ["A0(p2) line 5, col 10 to line 5, col 33 of module M", 1],
      ],
      1,
    ]);
  });

  it('reports the seed in TLCGet("config")', async () => {
    const result = await check({
      source:
        '---- MODULE M ----\nEXTENDS TLC\nVARIABLE x\nInit == x = 0\nNext == UNCHANGED x\nASSUME TLCGet("config").seed = "-42"\n====',
      config: "INIT Init\nNEXT Next",
      seed: -42n,
    });
    expect(result.status).toBe("success");
  });
});

describe("random choices match TLC 1.7.4", () => {
  it("draws RandomSubset as TLC 1.7.4 does, and refuses to enumerate a large set of tuples", async () => {
    const result = await checkFixture("randomization", "RandomSubsetNext", "RandomSubsetNext", {
      seed: 4n,
      version: "1.7.4",
    });
    expect(result.failure?.trace.map((step) => step.state.x)).toEqual([39]);
    expect(result.failure?.message).toMatch(
      /RandomSubset\(tlc2\.value\.impl\.Value,tlc2\.value\.impl\.Value\),\nbut it produced the following error:\nAttempted to construct a set with too many elements \(>1000000\)\.$/,
    );
  });
});

describe("Randomization checks its set argument as TLC does", () => {
  const FINITE_REASON =
    "Attempted to check if expression of form {x \\in S : p(x)} is a finite set, but cannot check if S:\nNat\nis finite.";
  const DOMAIN_REASON =
    "Attempted to enumerate a set of the form [D -> R],but the domain D:\nNat\ncannot be enumerated.";

  const getJavaFailures = (method: string, reason: string) => {
    const message = `Attempted to apply the operator overridden by the Java method\npublic static tlc2.value.impl.Value tlc2.module.Randomization.${method},\nbut it produced the following error:\n${reason}`;
    return [
      message,
      75,
      0,
      `TLC threw an unexpected exception.\nThis was probably caused by an error in the spec or model.\nSee the User Output or TLC Console for clues to what happened.\nThe exception was a java.lang.RuntimeException\n: ${message}`,
      75,
      1,
    ];
  };

  it.each([
    ["RandomSetOfSubsets(1, 1, {n \\in Nat : n < 3})", FINITE_REASON],
    ["TestRandomSetOfSubsets(1, 1, {n \\in Nat : n < 3})", FINITE_REASON],
    ["RandomSetOfSubsets(1, 1, [Nat -> {1}])", DOMAIN_REASON],
  ])(
    "reports the error of checking the set in %s from inside the Java override, in Init and in Next",
    async (expression, reason) => {
      expect(await checkInitAndNext("Integers, TLC, Randomization", expression)).toEqual(
        getJavaFailures(
          "RandomSetOfSubsets(tlc2.value.impl.Value,tlc2.value.impl.Value,tlc2.value.impl.Value)",
          reason,
        ),
      );
    },
  );

  // Deviation from TLC: RandomSubset normalizes the null that toSetEnum gives for the domain Nat and throws a NullPointerException.
  it("reports the domain of [Nat -> {1}] that RandomSubset can't enumerate as TLC's enumeration of [D -> R] does, in Init and in Next", async () => {
    expect(
      await checkInitAndNext("Integers, TLC, Randomization", "RandomSubset(1, [Nat -> {1}])"),
    ).toEqual(
      getJavaFailures("RandomSubset(tlc2.value.impl.Value,tlc2.value.impl.Value)", DOMAIN_REASON),
    );
  });

  it.each([
    [
      "RandomSubset(1, [{w \\in SUBSET {1} : PrintT(IF w = {} THEN 1 ELSE 2)} -> {1}]) = {}",
      "111112",
    ],
    [
      "RandomSubset(1, [{1} -> {w \\in SUBSET {1} : PrintT(IF w = {} THEN 1 ELSE 2)}]) = {}",
      "11112",
    ],
    [
      "RandomSubset(0, [a : {w \\in SUBSET {1} : PrintT(IF w = {} THEN 1 ELSE 2)}, b : {1}]) = {}",
      "11112",
    ],
    [
      "RandomSubset(2, ({1, 2} \\X {w \\in SUBSET {1} : PrintT(IF w = {} THEN 1 ELSE 2)})) = {}",
      "11112",
    ],
    [
      "RandomSubset(1, [1..40 -> {w \\in SUBSET {1} : PrintT(IF w = {} THEN 1 ELSE 2)}]) = {}",
      "11112",
    ],
    [
      "RandomSubset(1, (({w \\in SUBSET {1} : PrintT(IF w = {} THEN 1 ELSE 2)} \\cup {{3}}) \\X {1})) = {}",
      "12",
    ],
    ["RandomSubset(1, UNION {{w \\in SUBSET {1} : PrintT(IF w = {} THEN 1 ELSE 2)}}) = {}", "12"],
    [
      "RandomSetOfSubsets(1, 1, [{w \\in SUBSET {1} : PrintT(IF w = {} THEN 1 ELSE 2)} -> {1}]) = {}",
      "1111112",
    ],
    [
      "RandomSetOfSubsets(1, 1, [{1, 2} -> {w \\in SUBSET {1} : PrintT(IF w = {} THEN 1 ELSE 2)}]) = {}",
      "1112",
    ],
    [
      "RandomSetOfSubsets(1, 1, ({1, 2} \\X {w \\in SUBSET {1} : PrintT(IF w = {} THEN 1 ELSE 2)})) = {}",
      "1112",
    ],
  ])(
    "evaluates the filter in %s as often as TLC, with and without -coverage",
    async (expression, expected) => {
      for (const coverage of [undefined, 1]) {
        const outputs: string[] = [];
        await check({
          source: `---- MODULE M ----\nEXTENDS Integers, TLC, Randomization\nVARIABLE x\nInit == x = 0 /\\ ${expression}\nNext == UNCHANGED x\n====`,
          config: "INIT Init\nNEXT Next",
          seed: 4n,
          coverage,
          onPrint: (line) => outputs.push(line),
        });
        expect(outputs.join("")).toBe(expected);
      }
    },
  );

  it("draws <<>> from [{} -> Nat] without enumerating Nat, as TLC does", async () => {
    const outputs: string[] = [];
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Integers, TLC, Randomization\nVARIABLE x\nInit == x = 0\nNext == x < 2 /\\ x' = x + 1 /\\ PrintT(RandomSubset(1, [{} -> Nat]))\n====",
      config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
      onPrint: (line) => outputs.push(line),
    });
    expect([result.status, result.generatedStates, outputs]).toEqual([
      "success",
      3,
      ["{<<>>}", "{<<>>}"],
    ]);
  });
});
