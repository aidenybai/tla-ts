import { describe, expect, it } from "vite-plus/test";
import { check, formatValue, parseConfig, TlaConfigError, type TraceStep } from "../../src";
import { simulate } from "../../src/simulate";
import { formatState } from "../../src/values";
import { checkFixture } from "./check-harness";

const checkAlias = (configName: string) => checkFixture("alias", "Alias", configName);

const checkModule = (body: string, config: string) =>
  check({
    source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\n${body}\n====`,
    config: `INIT Init\nNEXT Next\n${config}`,
  });

const getAliasRegisters = async (
  setup: string,
  invariant: string,
  config: string,
  maxSetSize: number | undefined,
) =>
  (
    await check({
      source: `---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLE x\n${setup}\nNext == x < 3 /\\ x' = x + 1 /\\ TLCSet(1, TLCGet(1) + 1)\nInv == ${invariant}\nAlias == [x |-> x, register |-> TLCGet(1)]\n====`,
      config: `INIT Init\nNEXT Next\nALIAS Alias\n${config}`,
      maxSetSize,
    })
  ).violation?.trace.map((step) => formatValue(step.state.register));

const formatTrace = (trace: TraceStep[] | undefined) =>
  (trace ?? []).map((step) =>
    Object.entries(step.state).map((entry) => `${entry[0]} = ${formatValue(entry[1])}`),
  );

describe("ALIAS matches TLC", () => {
  // Deviation from TLC: StatePrinter fingerprints each state it prints, so TLC's trace stops at y = 1 \ 0 with "Attempted to enumerate S \ T".
  it("prints an alias that binds a variable to a value that can't be fingerprinted", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Naturals\nVARIABLES x, y\nInit == x = 0 /\\ y = 0\nNext == x' = x + 1 /\\ y' = y\nAlias == [x |-> x, y |-> IF x = 1 THEN 1 \\ 0 ELSE 0]\nInv == x < 2\n====",
      config: "INIT Init\nNEXT Next\nALIAS Alias\nINVARIANT Inv",
    });
    expect(formatTrace(result.violation?.trace)).toEqual([
      ["x = 0", "y = 0"],
      ["x = 1", "y = 1 \\ 0"],
      ["x = 2", "y = 0"],
    ]);
  });

  it.each([
    ["[b |-> 7, a |-> n]", ["[b |-> 7, a |-> 0]", "[b |-> 7, a |-> 1]", "[b |-> 7, a |-> 2]"]],
    [
      "<<[b |-> 7, a |-> n]>>",
      ["<<[b |-> 7, a |-> 0]>>", "<<[b |-> 7, a |-> 1]>>", "<<[b |-> 7, a |-> 2]>>"],
    ],
  ])(
    "prints the record an alias field named like a variable builds in %s in its written order, as TLC formats each state before it fingerprints it",
    async (field, expected) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLES s, n\nInit == s = [a |-> 0, b |-> 0] /\\ n = 0\nNext == n < 2 /\\ n' = n + 1 /\\ s' = [b |-> n, a |-> n]\nInv == n < 2\nAlias == [s |-> ${field}, n |-> n]\n====`,
        config: "INIT Init\nNEXT Next\nINVARIANT Inv\nALIAS Alias",
      });
      expect(result.violation?.trace.map((step) => formatValue(step.state.s))).toEqual(expected);
    },
  );

  it("pads a value that _format prints in capitals after it grows, as Java's Formatter does", async () => {
    const result = await checkModule(
      'Next == x\' = x + 1\nInv == x < 1\nAlias == [_format |-> "[%2$6S]\\n", y |-> IF x > 5 THEN "a" ELSE "ß"]',
      "INVARIANT Inv\nALIAS Alias",
    );
    expect(result.violation?.trace.map((step) => formatState(step.state))).toEqual([
      '[  "SS"]\n',
      '[  "SS"]\n',
    ]);
  });

  it("prints a record that each aliased state shares in its written order until a state's fingerprint sorts it, as TLC does", async () => {
    const result = await check({
      source: `---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLES s, n\nInit == s = [a |-> 0, b |-> 0] /\\ n = 0 /\\ TLCSet(1, [b |-> 7, a |-> 8])\nNext == n < 2 /\\ n' = n + 1 /\\ s' = [b |-> n, a |-> n]\nInv == n < 2\nAlias == [s |-> TLCGet(1), n |-> n]\n====`,
      config: "INIT Init\nNEXT Next\nINVARIANT Inv\nALIAS Alias",
    });
    expect(result.violation?.trace.map((step) => formatValue(step.state.s))).toEqual([
      "[b |-> 7, a |-> 8]",
      "[b |-> 7, a |-> 8]",
      "[a |-> 8, b |-> 7]",
    ]);
  });

  it("prints the alias of each state in a safety trace", async () => {
    const result = await checkAlias("Alias");
    expect(result.status).toBe("invariant-violation");
    expect(formatTrace(result.violation?.trace)).toEqual(
      [1, 2, 3, 4].map((stateNumber) => [
        `yy = ${stateNumber % 2 === 0 ? "TRUE" : "FALSE"}`,
        `x = ${stateNumber}`,
        `a = ${stateNumber === 4 ? 0 : 1}`,
        `b = ${stateNumber === 4 ? "TRUE" : "FALSE"}`,
        `anim = "e1: ${stateNumber} e2: ${stateNumber % 2 === 0 ? "TRUE" : "FALSE"}"`,
        "te = TRUE",
        `lvl = <<${stateNumber}, ${stateNumber}>>`,
        `trc = <<${[1, 2, 3, 4]
          .slice(0, stateNumber)
          .map((step) => `[x |-> ${step}, y |-> ${step % 2 === 0 ? "TRUE" : "FALSE"}]`)
          .join(", ")}>>`,
      ]),
    );
  });

  it("evaluates the last state of a lasso against the state it loops back to", async () => {
    const result = await checkAlias("AliasLasso");
    expect([result.status, result.violation?.loopStart]).toEqual(["liveness-violation", 0]);
    expect(formatTrace(result.violation?.trace).map((step) => step.slice(2, 4))).toEqual([
      ["a = 1", "b = FALSE"],
      ["a = 1", "b = FALSE"],
      ["a = 1", "b = FALSE"],
      ["a = -3", "b = FALSE"],
    ]);
  });

  it("evaluates a stuttering state against itself", async () => {
    const result = await checkAlias("AliasStuttering");
    expect([result.status, result.violation?.loopStart]).toEqual(["liveness-violation", 0]);
    expect(formatTrace(result.violation?.trace).map((step) => step.slice(2, 4))).toEqual([
      ["a = 0", "b = TRUE"],
    ]);
  });

  it.each([
    [
      "an invariant",
      "Init == x = 0 /\\ TLCSet(1, 0)",
      "x < 3",
      "INVARIANT Inv",
      ["1", "1", "2", "3"],
    ],
    ["a deadlock", "Init == x = 0 /\\ TLCSet(1, 0)", "TRUE", "", ["2", "2", "2", "3"]],
    [
      "an initial state's successor",
      "Init == x = 0 /\\ TLCSet(1, 0)",
      "x < 1",
      "INVARIANT Inv",
      ["1", "2"],
    ],
    [
      "an invariant after ASSUME sets the register",
      "ASSUME TLCSet(1, 0)\nInit == x = 0",
      "x < 3",
      "INVARIANT Inv",
      ["4", "4", "5", "6"],
    ],
  ])(
    "aliases each state of a trace for %s as TLC's TLCTrace#printTrace rebuilds it, so the alias reads the registers set by then",
    async (_name, setup, invariant, config, registers) => {
      expect(await getAliasRegisters(setup, invariant, config, undefined)).toEqual(registers);
      expect(await getAliasRegisters(setup, invariant, config, 1_000_000)).toEqual(registers);
    },
  );

  it.each([
    ["(x + 1) % 3", 0, ["1", "2", "2"]],
    ["IF x = 3 THEN 1 ELSE x + 1", 1, ["1", "2", "3", "3"]],
  ])(
    "aliases each state of a lasso to x' = %s once it rebuilds the next, as TLC's LiveWorker#printTrace does",
    async (successor, loopStart, registers) => {
      const getLasso = async (maxSetSize: number | undefined) => {
        const result = await check({
          source: `---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLE x\nInit == x = 0 /\\ TLCSet(1, 0)\nNext == x' = (${successor}) /\\ TLCSet(1, TLCGet(1) + 1)\nSpec == Init /\\ [][Next]_x /\\ WF_x(Next)\nProp == <>[](x = 0)\nAlias == [x |-> x, register |-> TLCGet(1)]\n====`,
          config: "SPECIFICATION Spec\nPROPERTY Prop\nALIAS Alias",
          maxSetSize,
        });
        return [
          result.violation?.loopStart,
          result.violation?.trace.map((step) => formatValue(step.state.register)),
        ];
      };
      expect(await getLasso(undefined)).toEqual([loopStart, registers]);
      expect(await getLasso(1_000_000)).toEqual([loopStart, registers]);
    },
  );

  it.each([
    [
      "a lasso",
      "Next == x' = (x + 1) % 3 /\\ y' = y /\\ TLCSet(1, TLCGet(1) + 1)\nSpec == Init /\\ [][Next]_<<x, y>> /\\ WF_<<x, y>>(Next)\nProp == <>[](x = 0)",
      "SPECIFICATION Spec\nPROPERTY Prop",
      ["13", "14", "14"],
    ],
    [
      "an invariant under a VIEW",
      "Next == x < 3 /\\ x' = x + 1 /\\ y' = 1 - y /\\ TLCSet(1, TLCGet(1) + 1)\nInv == x < 3\nView == x",
      "INIT Init\nNEXT Next\nINVARIANT Inv\nVIEW View\nCHECK_DEADLOCK FALSE",
      ["4", "4", "5", "6"],
    ],
  ])(
    "rebuilds each state of %s once for the registers its ALIAS reads, as TLC does",
    async (_name, definitions, config, registers) => {
      const getRegisters = async (maxSetSize: number | undefined) =>
        (
          await check({
            source: `---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLES x, y\nASSUME TLCSet(1, 0)\nInit == x = 0 /\\ y = 0\n${definitions}\nAlias == [x |-> x, register |-> TLCGet(1)]\n====`,
            config: `${config}\nALIAS Alias`,
            maxSetSize,
          })
        ).violation?.trace.map((step) => formatValue(step.state.register));
      expect(await getRegisters(undefined)).toEqual(registers);
      expect(await getRegisters(1_000_000)).toEqual(registers);
    },
  );

  it.each([
    ["x < 1", ["1", "0"]],
    ["x < 3", ["0", "0", "2", "2"]],
  ])(
    "evaluates the ALIAS of each state before the VIEW that StatePrinter fingerprints it through, as TLC does, for Inv == %s",
    async (invariant, registers) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLE x\nInit == x = 0\nNext == x < 3 /\\ x' = x + 1\nInv == ${invariant}\nView == <<x, TLCSet(1, x)>>\nAlias == [x |-> x, g |-> TLCGet(1)]\n====`,
        config: "INIT Init\nNEXT Next\nINVARIANT Inv\nVIEW View\nALIAS Alias",
      });
      expect(result.violation?.trace.map((step) => formatValue(step.state.g))).toEqual(registers);
    },
  );

  it.each([
    [
      "a lasso",
      "Next == x' = (x + 1) % 3 /\\ y' = y /\\ Count\nSpec == Init /\\ [][Next]_<<x, y>> /\\ WF_<<x, y>>(Next)\nProp == <>[](x = 0)",
      "SPECIFICATION Spec\nPROPERTY Prop",
      [
        ["13", '"13"'],
        ["14", '"14"'],
        ["14", '"14"'],
      ],
    ],
    [
      "an invariant under a VIEW",
      "Next == x < 3 /\\ x' = x + 1 /\\ y' = 1 - y /\\ Count\nInv == x < 3\nView == x",
      "INIT Init\nNEXT Next\nINVARIANT Inv\nVIEW View\nCHECK_DEADLOCK FALSE",
      [
        ["4", '"4"'],
        ["4", '"4"'],
        ["5", '"5"'],
        ["6", '"6"'],
      ],
    ],
  ])(
    "rebuilds each state of %s once for the named registers and -D properties its ALIAS reads, as TLC does",
    async (_name, definitions, config, values) => {
      const getValues = async (maxSetSize: number | undefined) =>
        (
          await check({
            source: `---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLES x, y\nASSUME TLCSet("s:n", 0) /\\ TLCSet("-Dk", 0)\nCount == TLCSet("s:n", TLCGet("s:n") + 1) /\\ TLCSet("-Dk", 1 + CHOOSE n \\in 0..99 : ToString(n) = TLCGet("-Dk"))\nInit == x = 0 /\\ y = 0\n${definitions}\nAlias == [x |-> x, named |-> TLCGet("s:n"), property |-> TLCGet("-Dk")]\n====`,
            config: `${config}\nALIAS Alias`,
            maxSetSize,
          })
        ).violation?.trace.map((step) => [
          formatValue(step.state.named),
          formatValue(step.state.property),
        ]);
      expect(await getValues(undefined)).toEqual(values);
      expect(await getValues(1_000_000)).toEqual(values);
    },
  );

  it("adds _ALIASEvalError to the state when the alias fails", async () => {
    const next = "Next == x < 1 /\\ x' = x + 1\nArgument(n) == [n |-> n]\nConstant == [c |-> 1]";
    expect(
      await Promise.all(
        ["Undefined", "Argument", "Constant"].map(
          async (name) =>
            (await checkModule(next, `ALIAS ${name}`)).violation?.trace[0].state._ALIASEvalError,
        ),
      ),
    ).toEqual([
      "The alias Undefined specified in the configuration file\nis not defined in the specification.",
      "TLC requires alias not to take any argument, but one was given: Argument",
      "The alias Constant cannot be a constant.",
    ]);
    const result = await checkModule(
      "Next == x < 1 /\\ x' = x + 1\nAlias == [y |-> 1 \\div x]",
      "ALIAS Alias",
    );
    expect(Object.keys(result.violation?.trace[0].state ?? {})).toEqual(["x", "_ALIASEvalError"]);
    expect(result.violation?.trace[1].state).toEqual({ y: 1 });
  });

  it("marks the message of _ALIASEvalError as TLC does in -tool output", async () => {
    const result = await check({
      source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nNext == x < 1 /\\ x' = x + 1\nArgument(n) == [n |-> n]\n====`,
      config: "INIT Init\nNEXT Next\nALIAS Argument",
      isTool: true,
    });
    expect(result.violation?.trace[0].state._ALIASEvalError).toBe(
      "@!@!@STARTMSG 2228:0 @!@!@\nTLC requires alias not to take any argument, but one was given: Argument\n@!@!@ENDMSG 2228 @!@!@",
    );
  });

  it.each([
    ['("zeta" :> x) @@ ("alpha" :> x + 10)', ["alpha = 10", "zeta = 0"]],
    ["[zeta |-> x, alpha |-> x + 10]", ["zeta = 0", "alpha = 10"]],
  ])("names the fields of the alias %s in TLC's order", async (alias, fields) => {
    const result = await check({
      source: `---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLE x\nNames == {"alpha"}\nInit == x = 0\nNext == x < 2 /\\ x' = x + 1\nInv == x < 1\nAlias == ${alias}\n====`,
      config: "INIT Init\nNEXT Next\nINVARIANT Inv\nALIAS Alias",
    });
    expect(formatTrace(result.violation?.trace)[0]).toEqual(fields);
  });

  it("keeps the state when the alias is not a record", async () => {
    const result = await checkModule(
      "Next == x < 1 /\\ x' = x + 1\nAlias == x + 100",
      "ALIAS Alias",
    );
    expect(result.violation?.trace.map((step) => step.state)).toEqual([{ x: 0 }, { x: 1 }]);
  });

  it.each([
    ["[x |-> x + 10]", [[], ['<<"view", 11>>'], ['<<"view", 12>>']]],
    ["[y |-> x]", [[], [], []]],
  ])(
    "evaluates the VIEW on the variables the alias %s binds as TLC's StatePrinter prints each state",
    async (alias, printed) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLE x\nInit == x = 0\nNext == x < 3 /\\ x' = x + 1\nInv == x < 2\nView == <<PrintT(<<"view", x>>), x>>\nAlias == ${alias}\n====`,
        config: "INIT Init\nNEXT Next\nINVARIANT Inv\nVIEW View\nALIAS Alias",
        onPrint: () => {},
      });
      expect(result.violation?.trace.map((step) => step.aliasOutput ?? [])).toEqual(printed);
    },
  );

  it("evaluates the VIEW at level 1 on the state an alias binds, as TLC's RecordValue#toState builds it at the initial level", async () => {
    const result = await check({
      source:
        '---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLE x\nInit == x = 0\nNext == x < 3 /\\ x\' = x + 1\nInv == x < 2\nView == <<PrintT(<<"view", x, TLCGet("level")>>), x>>\nAlias == [x |-> x + 10]\n====',
      config: "INIT Init\nNEXT Next\nINVARIANT Inv\nVIEW View\nALIAS Alias",
      onPrint: () => {},
    });
    expect(result.violation?.trace.map((step) => step.aliasOutput ?? [])).toEqual([
      [],
      ['<<"view", 11, 1>>'],
      ['<<"view", 12, 1>>'],
    ]);
  });

  it("fingerprints the current state as it swaps the random for each Trace that the postcondition's alias rebuilds, as TLC's ConcurrentTLCTrace#getTrace does", async () => {
    const result = await check({
      source:
        '---- MODULE M ----\nEXTENDS Naturals, Sequences, TLC, TLCExt\nVARIABLE x\nInit == x = 0\nNext == x < 3 /\\ x\' = x + 1\nView == <<x, PrintT(<<"view", x>>)>>\nAlias == [x |-> x, t |-> Len(Trace)]\n====',
      config: "INIT Init\nNEXT Next\nVIEW View\nALIAS Alias",
      onPrint: () => {},
    });
    expect([result.status, result.violation?.traceOutput]).toEqual([
      "deadlock",
      [3, 0, 1, 2, 1, 1, 0, 1, 2, 0, 1, 0].map((value) => `<<"view", ${value}>>`),
    ]);
  });

  it("reseeds from the violating state after rebuilding a one-step trace for the postcondition, as TLC's TLCTrace#getTrace leaves the state printTrace made current", async () => {
    const result = await check({
      source: `---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLES x\nvars == <<x>>\nPow2[k \\in 0..4] == IF k = 0 THEN 1 ELSE 2 * Pow2[k - 1]\nInit == x = 0\nInc == x < 3 /\\ x' = x + 1\nDone == x = 3 /\\ UNCHANGED vars\nNext == Inc \\/ Done\nSpec == Init /\\ [][Next]_vars\nProp == [][x' # 1]_vars\nView == <<x, IF x = 3 THEN Pow2[8] ELSE 0, TLCSet(1, x), PrintT(<<"view", x, TLCGet(1)>>)>>\nAlias == [x |-> x, p |-> PrintT(<<"alias", x, x'>>)]\n====`,
      config: "SPECIFICATION Spec\nPROPERTY Prop\nVIEW View\nALIAS Alias\nCHECK_DEADLOCK FALSE",
      onPrint: () => {},
    });
    expect(result.violation?.traceOutput).toEqual([
      '<<"view", 1, 1>>',
      '<<"view", 0, 0>>',
      '<<"view", 1, 1>>',
      '<<"alias", 0, 1>>',
      '<<"alias", 1, 1>>',
    ]);
  });

  it("prints each alias of a trace that the VIEW fails on, where TLC fingerprints the alias and stops the trace", async () => {
    const result = await checkModule(
      'Next == x\' = x + 1\nInv == x < 3\nView == IF x < 11 THEN x ELSE x = "s"\nAlias == [x |-> x + 10]',
      "INVARIANT Inv\nVIEW View\nALIAS Alias",
    );
    expect([result.status, formatTrace(result.violation?.trace)]).toEqual([
      "invariant-violation",
      [["x = 10"], ["x = 11"], ["x = 12"], ["x = 13"]],
    ]);
  });

  it("rebuilds the path for an alias that reads Trace with the search's Trace, which the next-state relation reads, as TLC does", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Naturals, Sequences, TLCExt\nVARIABLE x\nInit == x = 0\nNext == x < 6 /\\ Len(Trace) >= 1 /\\ x' = x + 1\nInv == x < 3\nAlias == [x |-> x, t |-> Len(Trace)]\n====",
      config: "INIT Init\nNEXT Next\nINVARIANT Inv\nALIAS Alias",
    });
    expect([
      result.status,
      formatTrace(result.violation?.trace),
      [result.generatedStates, result.distinctStates, result.depth],
    ]).toEqual([
      "invariant-violation",
      [
        ["x = 0", "t = 1"],
        ["x = 1", "t = 2"],
        ["x = 2", "t = 3"],
        ["x = 3", "t = 4"],
      ],
      [4, 4, 4],
    ]);
  });

  it("rebuilds the path for an alias that reads Trace at the level of each state it rebuilds, as TLC does", async () => {
    const prints: string[] = [];
    const result = await check({
      source:
        '---- MODULE M ----\nEXTENDS Naturals, Sequences, TLC, TLCExt\nVARIABLE x\nInit == PrintT("init") /\\ x = 0\nNext == x < 6 /\\ PrintT(<<"next", x, TLCGet("level")>>) /\\ x\' = x + 1\nInv == x < 3\nAlias == [x |-> x, t |-> Len(Trace)]\n====',
      config: "INIT Init\nNEXT Next\nINVARIANT Inv\nALIAS Alias",
      onPrint: (text) => prints.push(text),
    });
    expect([prints, result.violation?.traceOutput]).toEqual([
      ['"init"', '<<"next", 0, 1>>', '<<"next", 1, 2>>', '<<"next", 2, 3>>'],
      [
        '"init"',
        '<<"next", 0, 1>>',
        '<<"next", 1, 2>>',
        '<<"next", 2, 3>>',
        '"init"',
        '"init"',
        '<<"next", 0, 1>>',
      ],
    ]);
  });

  it("prints a deadlocked initial state without the alias, as TLC does", async () => {
    const result = await checkModule("Next == x > 0 /\\ x' = x\nAlias == [y |-> x]", "ALIAS Alias");
    expect([result.status, result.violation?.trace[0].state]).toEqual(["deadlock", { x: 0 }]);
  });

  it("prints an initial state whose successors fail without the alias, as TLC does", async () => {
    const result = await checkModule("Next == x' = 1 \\div x\nAlias == [y |-> x]", "ALIAS Alias");
    expect([result.status, result.failure?.trace.map((step) => step.state)]).toEqual([
      "error",
      [{ x: 0 }],
    ]);
  });

  it.each(["model checking", "simulation"])(
    "adds _ALIASEvalError to an incomplete successor and the state before it in %s, as TLC does",
    async (mode) => {
      const source = `---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLES x, y\nInit == x = 0 /\\ y = 0\nNext == IF x < 2 THEN x' = x + 1 /\\ y' = y ELSE x' = x + 1\nAlias == [x |-> x, lvl |-> TLCGet("level"), nx |-> x', ny |-> y']\n====`;
      const config = "INIT Init\nNEXT Next\nALIAS Alias";
      const traces: TraceStep[][] = [];
      if (mode === "simulation") {
        simulate({
          source,
          config,
          seed: 0n,
          traceDepth: 6,
          traceCount: 1n,
          aril: 0n,
          isGenerating: false,
          scheduler: "random",
          onSimulation: (output) => {
            if (output.kind === "behavior") traces.push(output.trace);
          },
        });
      } else {
        traces.push((await check({ source, config })).failure?.trace ?? []);
      }
      const message =
        '_ALIASEvalError = "In evaluation, the identifier y is either undefined or not an operator.\\nline 6, col 63 to line 6, col 63 of module M"';
      expect(traces.map(formatTrace)).toEqual([
        [
          ["x = 0", "lvl = 1", "nx = 1", "ny = 0"],
          ["x = 1", "lvl = 2", "nx = 2", "ny = 0"],
          ["x = 2", "y = 0", message],
          ["x = 3", "y = null", message],
        ],
      ]);
    },
  );

  it("gives an incomplete successor its level and action in the ALIAS of a simulation, as TLC does", () => {
    const traces: TraceStep[][] = [];
    simulate({
      source:
        '---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLES x, y\nInit == x = 0 /\\ y = 0\nStep == x < 2 /\\ x\' = x + 1 /\\ y\' = y\nLast == x = 2 /\\ x\' = x + 1\nNext == Step \\/ Last\nAlias == [x |-> x, levels |-> <<TLCGet("level"), TLCGet("level")\'>>, action |-> TLCGet("action").name]\n====',
      config: "INIT Init\nNEXT Next\nALIAS Alias",
      seed: 0n,
      traceDepth: 6,
      traceCount: 1n,
      aril: 0n,
      isGenerating: false,
      scheduler: "random",
      onSimulation: (output) => {
        if (output.kind === "behavior") traces.push(output.trace);
      },
    });
    expect(traces.map(formatTrace)).toEqual([
      [
        ["x = 0", "levels = <<1, 2>>", 'action = "Init"'],
        ["x = 1", "levels = <<2, 3>>", 'action = "Step"'],
        ["x = 2", "levels = <<3, 4>>", 'action = "Step"'],
        ["x = 3", "levels = <<4, 4>>", 'action = "Last"'],
      ],
    ]);
  });

  it.each([
    ["an invariant", "x' = x + 1", "Prop == x < 2", "INVARIANT Prop", ["1, 2", "2, 3", "3, 3"]],
    [
      "a stuttering step",
      "x < 1 /\\ x' = x + 1",
      "Prop == <>(x = 9)",
      "PROPERTY Prop",
      ["1, 2", "2, 2"],
    ],
    [
      "a cycle",
      "x' = (IF x = 2 THEN 1 ELSE x + 1)",
      "Prop == <>(x = 9)",
      "PROPERTY Prop",
      ["1, 2", "2, 3", "3, 2"],
    ],
  ])(
    'reads TLCGet("level") primed in an ALIAS as the level of the next state of a trace to %s, as TLC does',
    async (_trace, next, property, config, levels) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLE x\nInit == x = 0\nNext == ${next}\nSpec == Init /\\ [][Next]_x /\\ WF_x(Next)\n${property}\nAlias == [levels |-> <<TLCGet("level"), TLCGet("level")'>>]\n====`,
        config: `SPECIFICATION Spec\nCHECK_DEADLOCK FALSE\nALIAS Alias\n${config}`,
      });
      expect(result.violation?.trace.map((step) => formatValue(step.state.levels))).toEqual(
        levels.map((pair) => `<<${pair}>>`),
      );
    },
  );

  it("prints the error state of a simulation without a depth bound without the alias, as TLC's Simulator does", () => {
    const states: TraceStep["state"][] = [];
    simulate({
      source:
        "---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nNext == x' = x + 1\nInv == x < 2\nAlias == [y |-> x]\n====",
      config: "INIT Init\nNEXT Next\nINVARIANT Inv\nALIAS Alias",
      seed: 4n,
      traceDepth: -1,
      traceCount: 1n,
      aril: 0n,
      isGenerating: false,
      scheduler: "random",
      onSimulation: (output) => {
        if (output.kind === "error-state") states.push(output.state);
      },
    });
    expect(states).toEqual([{ x: 2 }]);
  });

  it("rejects a second ALIAS", async () => {
    expect(() => parseConfig("ALIAS A\nALIAS B")).toThrow(TlaConfigError);
  });
});
