import { describe, expect, it } from "vite-plus/test";
import { check, formatValue } from "../../src";
import type { Expression } from "../../src/ast";
import type { TlcVersion } from "../../src/tlc/version";

const HEADER = [
  "EXTENDS Naturals, Sequences, TLC, FiniteSets",
  "VARIABLE x",
  'Name == <<"zero", "one">>',
  "Rec == [a |-> 1, b |-> 2]",
  'Map == 1 :> "a" @@ 2 :> "b"',
  "Op(i) == Name[i]",
].join("\n");

const formatCallStack = (expressions: Expression[] | undefined) =>
  expressions?.flatMap((expression, index) => {
    const range = expression.location.range;
    return range && expression !== expressions[index - 1]
      ? [`${range.start.line}.${range.start.column}-${range.end.line}.${range.end.column}`]
      : [];
  });

const checkSpec = (definitions: string, config: string, version?: TlcVersion) =>
  check({
    source: `---- MODULE M ----\n${HEADER}\n${definitions}\n====`,
    config,
    version,
    onPrint: () => {},
  });

const getFailure = async (
  definitions: string,
  config = "INIT Init\nNEXT Next",
  version?: TlcVersion,
) => {
  const result = await checkSpec(definitions, config, version);
  return {
    callStack: formatCallStack(result.failure?.callStack),
    liveCallStack: formatCallStack(result.failure?.liveCallStack),
    exitCode: result.failure?.exitCode,
  };
};

describe("the call stack of a replayed failure matches TLC", () => {
  it("walks the conjuncts and quantifiers of the next-state relation", async () => {
    expect(
      await getFailure("Init == x = 0\nNext == \\E i \\in {1, 2} : x' = x + Op(x + i)"),
    ).toEqual({ callStack: ["9.27-9.44", "9.32-9.44"], exitCode: 75 });
  });

  it("enters the definition that an action applies", async () => {
    expect(
      await getFailure("Step(n) == x' = n + Name[n + 2]\nInit == x = 0\nNext == Step(x)"),
    ).toEqual({ callStack: ["10.9-10.15", "8.12-8.31", "8.17-8.31"], exitCode: 75 });
  });

  it("walks the body of a function that an action applies", async () => {
    expect(await getFailure("Init == x = 0\nNext == [p \\in {1} |-> 0][1] /\\ x' = x")).toEqual({
      callStack: ["9.9-9.38", "9.9-9.28", "9.24-9.24"],
      exitCode: 75,
    });
  });

  it("builds a function that a LET defines where TLC needs its values, as TLC builds $NonRecursiveFcnSpec", async () => {
    expect(
      await getFailure(
        "Init == LET f[n \\in 0..2] == 10 \\div n IN x = DOMAIN f\nNext == UNCHANGED x",
      ),
    ).toEqual({
      callStack: ["8.9-8.54", "8.43-8.54", "8.47-8.54", "8.54-8.54", "8.13-8.38", "8.30-8.38"],
      exitCode: 75,
    });
  });

  it("keeps the conjuncts of a bulleted list that held", async () => {
    expect(
      await getFailure('Init == x = 0\nNext == /\\ Name[x + 1] # "z"\n        /\\ x\' = x + 1'),
    ).toEqual({ callStack: ["9.9-10.21", "9.12-9.28", "9.12-9.22"], exitCode: 75 });
  });

  it("ends each prefix of an infix conjunction after the parentheses of its last operand", async () => {
    expect(
      await getFailure(
        "Init == x = 0\nNext == (x < 3) /\\ (x' = x + 1) /\\ TRUE /\\ (x' # Name[3])",
      ),
    ).toEqual({
      callStack: [
        "9.9-9.57",
        "9.9-9.39",
        "9.9-9.31",
        "9.10-9.14",
        "9.21-9.30",
        "9.45-9.56",
        "9.50-9.56",
      ],
      exitCode: 75,
    });
  });

  it("checks an initial state of a filtered set of records before it tests the next record, as TLC's SetPredValue streams them", async () => {
    expect(
      await getFailure(
        "Init == x \\in {r \\in [a : 0..2] : 10 \\div (r.a - 2) # 99}\nNext == UNCHANGED x\nInv == 1 \\div x.a > 0",
        "INIT Init\nNEXT Next\nINVARIANT Inv",
      ),
    ).toEqual({ callStack: ["8.9-8.57", "10.8-10.21", "10.8-10.17"], exitCode: 75 });
  });

  it("evaluates the rest of an action for a record of a filtered set before it tests the next record, as TLC's SetPredValue streams them", async () => {
    expect(
      await getFailure(
        "Init == x = [a |-> 1]\nNext == x' \\in {r \\in [a : 0..2] : 10 \\div (r.a - 2) # 99} /\\ 1 \\div x'.a > 0",
      ),
    ).toEqual({ callStack: ["9.9-9.77", "9.9-9.58", "9.63-9.77", "9.63-9.73"], exitCode: 255 });
  });

  it("ends the call stack at an initial state that fails to fingerprint, where TLC adds the frames of the filter's later tests", async () => {
    expect(
      await getFailure(
        "Init == x \\in {r \\in [a : 0..2, b : BOOLEAN] : r.a = 0}\nNext == UNCHANGED x\nInv == x \\in SUBSET Nat",
        "INIT Init\nNEXT Next\nINVARIANT Inv",
      ),
    ).toEqual({ callStack: ["8.9-8.55", "10.8-10.23", "10.14-10.23"], exitCode: 75 });
  });

  it.each([
    ["[a : 0..2]", "10 \\div (r.a - 2) # 99", "x.a # 0", "[a |-> 0]"],
    ["SUBSET (0..2)", "10 \\div (Cardinality(r) - 2) # 99", "x # {}", "{}"],
  ])(
    "checks an initial state of a filtered %s before it tests the next element under -coverage",
    async (base, predicate, invariant, state) => {
      const result = await check({
        source: `---- MODULE M ----\n${HEADER}\nInit == x \\in {r \\in ${base} : ${predicate}}\nNext == UNCHANGED x\nInv == ${invariant}\n====`,
        config: "INIT Init\nNEXT Next\nINVARIANT Inv",
        coverage: 1,
        onPrint: () => {},
      });
      expect([
        result.status,
        result.violation?.trace.map((step) => formatValue(step.state.x)),
      ]).toEqual(["invariant-violation", [state]]);
    },
  );

  it("checks an initial state inside the initial predicate", async () => {
    expect(
      await getFailure(
        "Init == x = 0\nNext == x' = x + 1\nInv == Name[x + 1] = Name[x]",
        "INIT Init\nNEXT Next\nINVARIANT Inv",
      ),
    ).toEqual({ callStack: ["8.9-8.13", "10.8-10.28", "10.22-10.28"], exitCode: 75 });
  });

  it("finds an action enabled that leaves a variable unassigned", async () => {
    expect(
      await getFailure(
        "VARIABLE y\nInit == x \\in 0..1 /\\ y = TRUE\nA0 == x' = IF x < 1 THEN x + 1 ELSE x /\\ UNCHANGED y\nNext == A0\nInv == ENABLED A0",
        "INIT Init\nNEXT Next\nINVARIANT Inv",
      ),
    ).toEqual({
      callStack: [
        "9.9-9.30",
        "9.9-9.18",
        "9.23-9.30",
        "12.8-12.17",
        "12.16-12.17",
        "10.7-10.52",
        "10.12-10.52",
        "10.37-10.52",
      ],
      exitCode: 75,
    });
  });

  it("checks the constraints of a successor after the action", async () => {
    expect(
      await getFailure(
        'Init == x = 0\nNext == x\' = x + 1\nSmall == Name[x + 1] # "z"',
        "INIT Init\nNEXT Next\nCONSTRAINT Small",
      ),
    ).toEqual({ callStack: ["10.10-10.26", "10.10-10.20"], exitCode: 75 });
  });

  it("evaluates a selection under UNCHANGED, in which TLC finds no variable", async () => {
    const result = await checkSpec(
      "VARIABLE y\nPair == <<x, y>>\nInit == x = 0 /\\ y = 0\nNext == x' = 1 /\\ UNCHANGED Pair!2",
      "INIT Init\nNEXT Next",
    );
    expect([
      result.generatedStates,
      result.distinctStates,
      formatCallStack(result.failure?.callStack)?.at(-1),
    ]).toEqual([1, 1, "9.14-9.14"]);
  });

  it.each([
    [
      "VARIABLE y\nPair == <<x, y>>\nInit == x = 0 /\\ y = 0\nNext == x' = 1 /\\ UNCHANGED Pair!2",
      ["11.9-11.34", "11.9-11.14", "11.19-11.34", "11.29-11.34", "9.14-9.14"],
    ],
    [
      'Pair == {Name[x + 3], 1}\nInit == x = 0\nNext == x\' = 1 /\\ Pair!1 = "a"',
      ["10.9-10.30", "10.9-10.14", "10.19-10.30", "10.19-10.24", "8.10-8.20"],
    ],
    [
      'Sel == LET k == 3 IN {Name[k], 1}\nInit == x = 0\nNext == x\' = 1 /\\ Sel!1!1 = "a"',
      ["10.9-10.31", "10.9-10.14", "10.19-10.31", "10.19-10.25", "8.23-8.29"],
    ],
    [
      'Sel(k) == {Name[k], 1}\nInit == x = 0\nNext == x\' = 1 /\\ Sel(3)!1 = "a"',
      ["10.9-10.32", "10.9-10.14", "10.19-10.32", "10.19-10.26", "8.12-8.18"],
    ],
    [
      'Sel == \\A k \\in {1} : Name[k + 2] = "a"\nInit == x = 0\nNext == x\' = 1 /\\ Sel!(1)',
      ["10.9-10.25", "10.9-10.14", "10.19-10.25", "8.23-8.39", "8.23-8.33"],
    ],
  ])("enters a selection where SANY's $Nop or LAMBDA is in %j", async (definitions, callStack) => {
    expect(await getFailure(definitions)).toEqual({ callStack, exitCode: 75 });
  });

  it("stops at a failure of the next-state relation under -continue, where TLC goes on to report a deadlock", async () => {
    const result = await check({
      source: `---- MODULE M ----\n${HEADER}\nInit == x = 0\nNext == x' = (x /\\ TRUE)\n====`,
      config: "INIT Init\nNEXT Next",
      isContinued: true,
      onPrint: () => {},
    });
    expect([
      result.status,
      result.failure?.exitCode,
      formatCallStack(result.failure?.callStack),
    ]).toEqual(["error", 75, ["9.9-9.24", "9.15-9.23"]]);
  });

  it("reports a failed invariant once under -continue, where TLC reports it again with the code of its error", async () => {
    const result = await check({
      source: `---- MODULE M ----\n${HEADER}\nInit == x = 0\nNext == x' = x + 1\nInv == x < 2 \\/ Assert(FALSE, "bound")\n====`,
      config: "INIT Init\nNEXT Next\nINVARIANT Inv",
      isContinued: true,
    });
    expect([result.failure?.code, result.failure?.exitCode, result.failure?.trace.length]).toEqual([
      2111, 76, 3,
    ]);
  });

  it.each([
    [true, ["Inv: [a |-> 1] [a |-> 3]", "Inv: [a |-> 1] [a |-> 4]"], [5, 3]],
    [false, [], [4, 1]],
  ])(
    "reports what the replay of a failed invariant finds in later successors when isContinued is %s, like TLC's ModelChecker#doNext",
    async (isContinued, violations, counts) => {
      const result = await check({
        source:
          "---- MODULE M ----\nEXTENDS Integers\nVARIABLE y\nInit == y = [a |-> 1]\nNext == y' \\in {r \\in [a : 0..4] : 10 \\div (r.a - 5) # 99}\nInv == 2 \\div y.a > 0\n====",
        config: "INIT Init\nNEXT Next\nINVARIANT Inv",
        isContinued,
      });
      expect([
        result.failure?.code,
        result.failure?.exitCode,
        (result.failure?.trailingOutput ?? []).flatMap((line) =>
          typeof line === "object" && line.kind === "violation"
            ? [
                `${line.violation.name}: ${line.violation.trace.map((step) => formatValue(step.state.y)).join(" ")}`,
              ]
            : [],
        ),
        [result.distinctStates, result.queuedStates],
      ]).toEqual([2111, 76, violations, counts]);
    },
  );

  it("reports a failed constraint once under -continue, where TLC's replay fails on it again and reports it twice", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Integers\nVARIABLE y\nInit == y = [a |-> 1]\nNext == y' \\in {r \\in [a : 0..2] : 10 \\div (r.a - 3) # 99}\nCon == 1 \\div y.a > 0\n====",
      config: "INIT Init\nNEXT Next\nCONSTRAINT Con",
      isContinued: true,
    });
    expect([
      result.failure?.message,
      result.failure?.trace.length,
      result.failure?.trailingOutput ?? [],
      formatCallStack(result.failure?.callStack),
      result.failure?.exitCode,
    ]).toEqual(["The second argument of \\div is 0.", 2, [], ["6.8-6.21", "6.8-6.17"], 255]);
  });

  it("reports a failed action property once under -continue, where TLC's Worker#doNextFailed and its replay report it three more times", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Integers\nVARIABLE y\nInit == y = [a |-> 1]\nNext == y' \\in {r \\in [a : 0..2] : 10 \\div (r.a - 3) # 99}\nProp == [][1 \\div y'.a > 0]_y\n====",
      config: "INIT Init\nNEXT Next\nPROPERTY Prop",
      isContinued: true,
    });
    expect([
      result.failure?.message,
      result.failure?.trace.length,
      result.failure?.trailingOutput ?? [],
      formatCallStack(result.failure?.callStack),
      result.failure?.exitCode,
    ]).toEqual([
      "Evaluating action property Prop failed.\nThe second argument of \\div is 0.",
      2,
      [],
      ["6.11-6.29", "6.12-6.26", "6.12-6.22"],
      255,
    ]);
  });

  it("reports a violating step that fails to rebuild as a failure of the next-state relation under -continue, where TLC reports it as a failure of the invariant", async () => {
    const kinds: string[] = [];
    const result = await check({
      source: `---- MODULE M ----\n${HEADER}\nInit == x = 0\nNext == x >= 0 /\\ (x' = x + 1 \\/ (x = 1 /\\ x' = 5 /\\ 1))\nInv == x < 2\n====`,
      config: "INIT Init\nNEXT Next\nINVARIANT Inv",
      isContinued: true,
      onProgress: (progress) => kinds.push(progress.kind),
    });
    expect([
      result.status,
      kinds.includes("violation"),
      result.failure?.code,
      result.failure?.exitCode,
      result.failure?.trace.length,
    ]).toEqual(["error", false, 1000, 75, 2]);
  });

  it("exits with the code of a standard module's failure in an action property", async () => {
    const failure = await getFailure(
      "Init == x = 0\nNext == x < 3 /\\ x' = x + 1\nSpec == Init /\\ [][Next]_x\nProp == [][1 \\div (1 - x) = 1]_x",
      "SPECIFICATION Spec\nPROPERTY Prop",
    );
    expect(failure).toEqual({
      callStack: ["11.11-11.32", "11.12-11.29", "11.12-11.25"],
      exitCode: 255,
    });
  });

  const FAIRNESS = "Spec == Init /\\ [][Next]_x /\\ WF_x(Fair)\nLive == []<>(x = 0)";

  const LIVE_STACK = ["13.36-13.39", "12.9-12.12", "11.9-11.14", "11.9-11.9"];

  it.each([
    [undefined, "1 \\div x", [...LIVE_STACK, "9.6-9.18", "9.11-9.18"], 255],
    ["1.7.4" as const, "1 \\div x", ["9.6-9.18", "9.11-9.18"], 255],
    [undefined, "CHOOSE y \\in {} : TRUE", [...LIVE_STACK, "9.6-9.32", "9.11-9.32"], 255],
    ["1.7.4" as const, "CHOOSE y \\in {} : TRUE", ["9.6-9.32", "9.11-9.32"], 75],
  ])(
    "prints where adding a state whose next states fail to the behavior graph fails (TLC %s, %s)",
    async (version, value, callStack, exitCode) => {
      expect(
        await getFailure(
          `Init == x = 0\nA == x' = ${value}\nB == x' = x\nNext == A \\/ B\nFair == Next\n${FAIRNESS}`,
          "SPECIFICATION Spec\nPROPERTY Live",
          version,
        ),
      ).toEqual({ callStack, exitCode });
    },
  );

  it("walks the conjuncts of a fair action after it assigns every variable", async () => {
    expect(
      await getFailure(
        "Init == x = 0\nA == x' = x /\\ (IF x = 0 THEN 3 ELSE TRUE)\nSpec == Init /\\ [][x' = x]_x /\\ WF_x(A)\nP == <>(x = 0)",
        "SPECIFICATION Spec\nPROPERTY P",
      ),
    ).toEqual({
      liveCallStack: ["10.38-10.38", "9.6-9.42", "9.6-9.11", "9.17-9.41", "9.31-9.31"],
      exitCode: 255,
    });
  });

  it.each([
    [undefined, "deadlock", ["12.36-12.39", "9.9-9.27", "9.14-9.27"]],
    [undefined, "invariant-violation", ["12.36-12.39", "9.9-9.27", "9.14-9.27"]],
    ["1.7.4" as const, "invariant-violation", undefined],
  ])(
    "prints where adding a state to the behavior graph fails after a violation (TLC %s, %s)",
    async (version, status, callStack) => {
      const result = await checkSpec(
        `Init == x = 0\nFair == x' = 1 \\div (x - 1)\nNext == x < ${status === "deadlock" ? 1 : 3} /\\ x' = x + 1\nInv == x < 2\n${FAIRNESS}`,
        "SPECIFICATION Spec\nPROPERTY Live\nINVARIANT Inv",
        version,
      );
      expect([result.status, formatCallStack(result.liveCallStack)]).toEqual([status, callStack]);
    },
  );

  it("enters the prefix of a chain of conjuncts below the temporal level as one formula, as TLC does", async () => {
    expect(
      await getFailure(
        'Init == x \\in [{1, 2} -> 0..1]\nNext == UNCHANGED x\nProp == <>(x[1] = 0 /\\ (x[2] > 5 \\/ Assert(x[2] > 5, "bound")) /\\ [](x[1] = 0))',
        "INIT Init\nNEXT Next\nPROPERTY Prop",
      ),
    ).toEqual({
      callStack: ["8.9-8.30", "10.12-10.62", "10.25-10.61", "10.37-10.61"],
      exitCode: 75,
    });
  });

  const BAD = "x = 1 /\\ CHOOSE y \\in {} : y = x";

  it.each([
    ["<>(x = 2)", `[]<>(${BAD})`, "1 - x", "Safe\nPROPERTY Bad", undefined],
    ["<>(x = 2)", `[]<>(${BAD})`, "1 - x", "Bad\nPROPERTY Safe", ["11.13-11.44", "11.22-11.44"]],
    ["<>(x < 2)", `[]<>(${BAD})`, "1 - x", "Safe\nPROPERTY Bad", ["11.13-11.44", "11.22-11.44"]],
    ["[]<>(x = 0)", `<>(x = 2) \\/ []<>(${BAD})`, "1 - x", "Safe\nPROPERTY Bad", undefined],
    [
      "[]<>(x = 0)",
      `<>(x = 2) \\/ []<>(${BAD})`,
      "(x + 1) % 3",
      "Safe\nPROPERTY Bad",
      ["11.26-11.57", "11.35-11.57"],
    ],
  ])(
    "prints no call stack where TLC's rerun first fails on a branch that already holds the state (Safe == %s, Bad == %s, Next == x' = %s)",
    async (safe, bad, next, properties, callStack) => {
      expect(
        await getFailure(
          `Init == x = 0\nNext == x' = ${next}\nSafe == ${safe}\nBad == ${bad}`,
          `INIT Init\nNEXT Next\nPROPERTY ${properties}`,
        ),
      ).toEqual({ liveCallStack: callStack, exitCode: 255 });
    },
  );

  it.each([
    ["passes", 2000, undefined, 255, true],
    [
      "fails",
      500,
      ["6.42-6.105", "6.42-6.74", "6.42-6.63", "6.68-6.74", "6.79-6.105", "6.84-6.105"],
      75,
      false,
    ],
  ])(
    "replays a failed liveness check with the main thread's generator and reports the replay when it %s, as TLC does",
    async (_name, bound, callStack, exitCode, hasOutDegrees) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLE n\nInit == n = 0\nA0 == n < 2 /\\ n' = n + 1 /\\ PrintT(<<"A0", n, RandomElement(1..1000)>>)\nA1 == LET d == RandomElement(1..1000) IN PrintT(<<"A1", n, d>>) /\\ d > ${bound} /\\ n' = CHOOSE x \\in {} : TRUE\nB == n' = CHOOSE x \\in {} : TRUE\nNext == A0 \\/ A1\nSpec == Init /\\ [][Next]_n /\\ WF_n(B)\nProp == <>(n = 2)\n====`,
        config: "SPECIFICATION Spec\nPROPERTY Prop",
        seed: 4n,
        onPrint: () => {},
      });
      expect([
        result.failure?.trailingOutput,
        formatCallStack(result.failure?.liveCallStack),
        formatCallStack(result.failure?.callStack),
        result.failure?.exitCode,
        result.outDegrees !== undefined,
      ]).toEqual([
        ['<<"A0", 0, 731>>', '<<"A1", 0, 919>>'],
        ["9.36-9.36", "7.6-7.32", "7.11-7.32"],
        callStack,
        exitCode,
        hasOutDegrees,
      ]);
    },
  );

  it.each([
    [undefined, [1, 1]],
    ["1.7.4" as const, [0, 1]],
  ])(
    "counts a deadlocked state it fails to add to the behavior graph as expanded (TLC %s)",
    async (version, outDegrees) => {
      const result = await checkSpec(
        `Init == x = 0\nFair == x' = 1 \\div (x - 1)\nNext == x < 1 /\\ x' = x + 1\n${FAIRNESS}`,
        "SPECIFICATION Spec\nPROPERTY Live",
        version,
      );
      expect(result.violationOutDegrees?.slice(0, 2)).toEqual(outDegrees);
    },
  );

  it.each([
    ["", 2],
    ["\nINVARIANT Inv", 1],
  ])(
    "queues a successor that only the rerun finds when it holds the invariants, as TLC's doNext does (config %j)",
    async (invariant, queuedStates) => {
      const result = await checkSpec(
        `Init == x = 0\nNext == (x' = IF TLCGet("stats").distinct < 2 THEN 1 ELSE 2) \\/ (TLCGet(1) >= 0 /\\ x' = 3)\nInv == x # 2`,
        `INIT Init\nNEXT Next${invariant}`,
      );
      expect([result.generatedStates, result.distinctStates, result.queuedStates]).toEqual([
        2,
        3,
        queuedStates,
      ]);
    },
  );
});

describe("the replay of a failed initial state matches TLC", () => {
  const replayInit = async (init: string, inv: string) => {
    const result = await checkSpec(
      `Init == ${init}\nNext == x' = x\nInv == ${inv}`,
      "INIT Init\nNEXT Next\nINVARIANT Inv",
    );
    return [result.generatedStates, result.failure?.trailingOutput];
  };

  const getProgress = (count: number) => ({ kind: "initial-states-progress", count });

  it("reports its progress again as it generates the initial states", async () => {
    expect(await replayInit("x \\in 1..6", "x < 5 \\/ (CHOOSE y \\in {} : TRUE)")).toEqual([
      5,
      [getProgress(2), getProgress(4)],
    ]);
  });

  it("counts an illegal initial state before it reports it", async () => {
    const counts: number[] = [];
    await check({
      source: `---- MODULE M ----\n${HEADER}\nInit == \\E i \\in 1..3 : i < 3 => x = i\nNext == x' = x\n====`,
      config: "INIT Init\nNEXT Next",
      onPrint: () => {},
      onProgress: (event) => {
        if (event.kind === "initial-states-progress") counts.push(event.count);
      },
    });
    expect(counts).toEqual([2]);
  });

  it("reports each violated invariant again under -continue until it fails", async () => {
    const result = await check({
      source: `---- MODULE M ----\n${HEADER}\nInit == x \\in 1..3\nNext == x' = x\nInv0 == x > 5\nInv1 == x # 2 \\/ CHOOSE e \\in {} : TRUE\n====`,
      config: "INIT Init\nNEXT Next\nINVARIANT Inv0\nINVARIANT Inv1",
      isContinued: true,
      onPrint: () => {},
    });
    expect([
      result.generatedStates,
      result.failure?.trailingOutput?.map((line) =>
        typeof line !== "string" && line.kind === "initial-state-violation"
          ? `${line.name} ${formatValue(line.state.x)}`
          : line,
      ),
      formatCallStack(result.failure?.callStack),
    ]).toEqual([2, ["Inv0 1", "Inv0 2"], ["8.9-8.18", "11.9-11.39", "11.18-11.39"]]);
  });

  it("counts every initial state after it fails to fingerprint one", async () => {
    expect(await replayInit("x \\in [a : 0..1, b : BOOLEAN]", "3 \\notin (1 \\cup {1})")).toEqual([
      4,
      [getProgress(2)],
    ]);
  });
});

describe("the replay of an initial state that fails to join the behavior graph matches TLC", () => {
  it("names the invariant that the state violates when the ALIAS compares a set with a tuple, where TLC was unable to fingerprint", async () => {
    const result = await check({
      source: `---- MODULE M ----\n${HEADER}\nInit == x = <<0>>\nNext == UNCHANGED x\nSpec == Init /\\ [][Next]_x\nInv == x # <<0>>\nLive == [](ENABLED (x' = x /\\ x'[2] = 1) => <>(x = <<0>>))\nAlias == [x |-> x, isSame |-> {x} = x]\n====`,
      config: "SPECIFICATION Spec\nINVARIANT Inv\nPROPERTY Live\nALIAS Alias",
    });
    expect([
      result.failure?.message,
      result.failure?.exitCode,
      result.failure?.trailingOutput?.map((line) =>
        typeof line !== "string" && line.kind === "initial-state-violation"
          ? [line.name, line.state._ALIASEvalError]
          : line,
      ),
    ]).toEqual([
      "Attempted to access index 2 of tuple\n<<0>>\nwhich is out of bounds.",
      255,
      [["Inv", "Attempted to check equality of the set {<<0>>} with the value:\n<<0>>"]],
    ]);
  });

  it.each([undefined, "1.7.4" as const])(
    "adds a new state to the graph (TLC %s)",
    async (version) => {
      const result = await checkSpec(
        "Init == x \\in {0, 1}\nA == x' = Name[x + 3]\nSpec == Init /\\ [][A]_x\nP == [](ENABLED A => <>(x = 0))",
        "SPECIFICATION Spec\nPROPERTY P",
        version,
      );
      expect([
        formatCallStack(result.failure?.callStack),
        result.generatedStates,
        result.distinctStates,
        result.queuedStates,
      ]).toEqual([["8.9-8.20", "11.9-11.17", "11.17-11.17", "9.6-9.21", "9.11-9.21"], 2, 2, 2]);
    },
  );
});

it("reports a failure of a temporal property where TLC's rerun loses it to a FingerprintException", async () => {
  const result = await checkSpec(
    "Deep(a) == LET t == <<a>> IN t[a + 2]\nInit == x = 2\nNext == UNCHANGED x\nLive == []<>(Deep(x) > 0)",
    "INIT Init\nNEXT Next\nPROPERTY Live",
  );
  expect([
    result.failure?.message,
    formatCallStack(result.failure?.callStack),
    result.failure?.exitCode,
  ]).toEqual([
    "TLC threw an unexpected exception.\nThis was probably caused by an error in the spec or model.\nSee the User Output or TLC Console for clues to what happened.\nThe exception was a java.lang.RuntimeException\n: Attempted to access index 4 of tuple\n<<2>>\nwhich is out of bounds.",
    undefined,
    255,
  ]);
});
