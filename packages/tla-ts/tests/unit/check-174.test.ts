import { describe, expect, it } from "vite-plus/test";
import { check, TlaConfigError, TlaEvaluationError } from "../../src";
import { printResult } from "../../src/cli/tlc-output";
import {
  getUnexpectedException,
  STACK_OVERFLOW_MESSAGE,
  TlaStackOverflowError,
} from "../../src/errors";
import { getExitCode } from "../../src/exit-codes";
import { MESSAGE_CODE } from "../../src/tlc/messages";
import type { TlcVersion } from "../../src/tlc/version";
import { formatCallStackLines } from "./check-harness";

describe("check matches TLC 1.7.4", () => {
  const check174 = (definitions: string, config = "INIT Init\nNEXT Next") =>
    check({
      source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\n${definitions}\n====`,
      config,
      version: "1.7.4",
    });

  it.each([
    "[ i \\in {1,2} |-> i ] # [ i \\in {1,3} |-> FALSE]",
    "{[ i \\in {1,3} |-> FALSE], [ i \\in {1,2} |-> i]} # {}",
    "[a |-> 1, b |-> 1] # [a |-> TRUE, c |-> 1]",
  ])(
    "checks the domains before comparing incompatible entries in %s (TLC #652)",
    async (predicate) => {
      const result = await check174(`Init == x = 0\nNext == (${predicate}) /\\ x' = x`);
      expect([result.status, result.generatedStates, result.distinctStates]).toEqual([
        "success",
        2,
        1,
      ]);
    },
  );

  it("reads SUBSET 1..2 as the power set of 1..2, where SANY 1.7.4 reads (SUBSET 1)..2", async () => {
    const result = await check174("Init == x \\in SUBSET 1..2\nNext == x' = x");
    expect([result.status, result.distinctStates]).toEqual(["success", 4]);
  });

  it.each([
    ["[Nat -> {}]", ["FunctionSet"]],
    ["[{} -> Nat]", ["FunctionSet"]],
    ["[a : Nat, b : {}]", ["RecordSet"]],
    ["Nat \\X {}", ["Product"]],
    ["[a : [Nat -> {}], b : {}]", ["RecordSet", "FunctionSet"]],
  ])(
    "reports the set that failed to open in %s before reaching an empty component",
    async (set, sources) => {
      const result = await check174(`Init == x = 0\nNext == (\\A f \\in ${set} : TRUE) /\\ x' = x`);
      expect(result.failure?.fingerprint?.sources.map((source) => source.kind)).toEqual(sources);
    },
  );

  it.each(["{} \\X Nat", "[a : {}, b : [Nat -> {}]]", "[{} -> [Nat -> {}]]"])(
    "leaves the unused set in %s unopened",
    async (set) => {
      const result = await check174(`Init == x = 0\nNext == (\\A f \\in ${set} : TRUE) /\\ x' = x`);
      expect(result.status).toBe("success");
    },
  );

  it("keeps the outdegree of the states it expanded before a violation, a deadlocked state among them", async () => {
    const invariant = await check174(
      "Init == x = 0\nNext == x' = x + 1\nInv == x < 2",
      "INIT Init\nNEXT Next\nINVARIANT Inv",
    );
    expect(invariant.violationOutDegrees?.slice(0, 3)).toEqual([0, 1, 0]);
    const deadlock = await check174("Init == x = 0\nNext == x < 2 /\\ x' = x + 1");
    expect(deadlock.violationOutDegrees?.slice(0, 3)).toEqual([1, 2, 0]);
  });

  it("leaves out the outdegree of the state whose invariant it failed to evaluate", async () => {
    const source =
      "---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nNext == \\E n \\in {1, 2} : x' = x + n\nInv == x # 3 \\/ CHOOSE n \\in {} : TRUE\n====";
    const getOutDegrees = async (version: TlcVersion) => {
      const result = await check({
        source,
        config: "INIT Init\nNEXT Next\nINVARIANT Inv",
        version,
      });
      return result.outDegrees?.slice(0, 3);
    };
    expect(await getOutDegrees("1.7.4")).toEqual([0, 0, 1]);
    expect(await getOutDegrees("master")).toEqual([0, 1, 1]);
  });

  it("words a missing tuple index or record field as TLC 1.7.4 does", async () => {
    const tuple = await check174(
      'Init == x = 0\nNext == x\' = x + 1\nName == <<"zero", "one">>\nInv == Name[x + 1] # "none"',
      "INIT Init\nNEXT Next\nINVARIANT Inv",
    );
    expect(tuple.failure?.message).toContain(
      'Attempted to apply tuple\n<<"zero", "one">>\nto integer 3 which is out of domain.',
    );
    const record = await check174(
      'Init == x = 0\nNext == x\' = x + 1\nR == [a |-> 1]\nInv == R[IF x = 0 THEN "a" ELSE "b"] = 1',
      "INIT Init\nNEXT Next\nINVARIANT Inv",
    );
    expect(record.failure?.message).toContain(
      "Attempted to apply the record\n[a |-> 1]\nto nonexistent record field b.",
    );
  });

  it("reports an error in adding a state to the behavior graph as TLC 1.7.4's worker does", async () => {
    const result = await check174(
      "Init == x = 0\nNext == x' = 1 - x\nSpec == Init /\\ [][Next]_x\nProp == []<>(1 \\div x = 1)",
      "SPECIFICATION Spec\nPROPERTY Prop",
    );
    expect(result.failure?.message).toBe(
      "TLC threw an unexpected exception.\nThis was probably caused by an error in the spec or model.\nSee the User Output or TLC Console for clues to what happened.\nThe exception was a tlc2.tool.EvalException\n: The second argument of \\div is 0.",
    );
    expect([result.failure?.trace, result.failure?.callStack, result.failure?.exitCode]).toEqual([
      [],
      undefined,
      255,
    ]);
  });

  const checkProperty = (property: string, version?: "1.7.4") =>
    check({
      source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x, b\nInit == x = 0 /\\ b = FALSE\nNext == x' = x /\\ b' = ~b\nSpec == Init /\\ [][Next]_<<x, b>>\n${property}\n====`,
      config: "SPECIFICATION Spec\nPROPERTY P",
      version,
    });

  it.each([
    [undefined, "P == []b", "b"],
    [undefined, "P == []FALSE", "FALSE"],
    [undefined, "P == [](x # 0) /\\ TRUE", "line 7, col 6 to line 7, col 14 of module M"],
    [undefined, "P == x # 0 /\\ TRUE", "line 7, col 6 to line 7, col 10 of module M"],
    [undefined, "Q == [][b' = b]_b\nP == Q /\\ TRUE", "Q"],
    [undefined, "P == \\A c \\in {0, 1} : x # c", "line 7, col 24 to line 7, col 28 of module M"],
    [
      undefined,
      "P == \\A c \\in IF TRUE THEN {0, 1} ELSE {x} : x # c",
      "line 7, col 46 to line 7, col 50 of module M",
    ],
    [undefined, "P == \\A c \\in {x} : x # c", "P"],
    ["1.7.4" as const, "P == \\A c \\in {0, 1} : x # c", "P"],
  ])(
    "names the violated part of a property as TLC %s does: %s",
    async (version, property, name) => {
      expect((await checkProperty(property, version)).violation?.name).toBe(name);
    },
  );

  it("reports a property over a set that is empty without reading its variable as a tautology", async () => {
    await expect(checkProperty("P == \\A c \\in {n + x : n \\in {}} : x # c")).rejects.toThrow(
      "Temporal formula is a tautology (its negation is unsatisfiable).",
    );
  });

  it.each([undefined, "1.7.4" as const])(
    "reports a property that quantifies over the empty set as a tautology (TLC %s)",
    async (version) => {
      await expect(checkProperty("P == \\A c \\in {} : []b", version)).rejects.toThrow(
        "Temporal formula is a tautology (its negation is unsatisfiable).",
      );
    },
  );

  it.each([
    [
      "<>(1 \\notin SUBSET 1)",
      "TLC threw an unexpected exception.\nThis was probably caused by an error in the spec or model.\nSee the User Output or TLC Console for clues to what happened.\nThe exception was a java.lang.RuntimeException\n: Attempted to check if the non-enumerable value\n1\nis element of\nSUBSET 1",
    ],
    [
      "<>(1 + 1)",
      "TLC expected a boolean value, but did not find one. line 6, col 9 to line 6, col 13 of module M",
    ],
    ["<>(\\b101 /\\ TRUE)", "TLC expected a boolean value, but did not find one. \\b101"],
  ])(
    "reports an error in the constant part of the property %s as TLC does",
    async (property, message) => {
      await expect(
        check({
          source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nSpec == Init /\\ [][x' = x]_x\nP == ${property}\n====`,
          config: "SPECIFICATION Spec\nPROPERTY P",
        }),
      ).rejects.toMatchObject({ message });
    },
  );

  it("exits successfully after an error in adding an initial state to the behavior graph, as TLC 1.7.4 does", async () => {
    const result = await check174(
      "Init == x = 0\nNext == (x = 0 /\\ x' = 1) \\/ UNCHANGED x\nSpec == Init /\\ [][Next]_x\nProp == <>~ENABLED (x' > x)",
      "SPECIFICATION Spec\nPROPERTY Prop",
    );
    expect(result.failure?.exitCode).toBe(0);
  });

  it.each(["s:name", "-Dname"])(
    "rejects the TLCSet key %j, which TLC 1.7.4 doesn't know",
    async (key) => {
      const result = await check174(
        `T == INSTANCE TLC\nInit == x = 0 /\\ T!TLCSet("${key}", 5)\nNext == UNCHANGED x`,
      );
      expect([result.failure?.message, result.failure?.exitCode]).toEqual([
        `The first argument of TLCSet should be a nonnegative integer, but instead it is:\n"${key}"`,
        75,
      ]);
    },
  );

  it("says which variables a successor leaves unassigned as TLC 1.7.4 does", async () => {
    const result = await check174("Init == x = 0\nNext == UNCHANGED <<>>");
    expect(result.failure?.message).toBe(
      "Successor state is not completely specified by the next-state action. The following variable is not assigned: x.\n",
    );
  });

  it("reports an error in adding a successor without the trace, as TLC 1.7.4's worker does", async () => {
    const result = await check174("Init == x = 0\nNext == x' = {x + 1} \\cup x");
    expect(result.failure?.message).toBe(
      "TLC threw an unexpected exception.\nThis was probably caused by an error in the spec or model.\nSee the User Output or TLC Console for clues to what happened.\nThe exception was a java.lang.RuntimeException\n: util.Assert$TLCRuntimeException: Attempted to enumerate S \\cup T when S:\n{1}\nand T:\n0\nare not both enumerable",
    );
    expect(result.failure?.trace).toEqual([]);
  });

  it("reads only the keys TLC 1.7.4's TLCGet has", async () => {
    const getRevision = async (version: TlcVersion) => {
      const result = await check({
        source:
          '---- MODULE M ----\nEXTENDS TLC\nVARIABLE x\nInit == x = TLCGet("revision").tag\nNext == UNCHANGED x\n====',
        config: "INIT Init\nNEXT Next",
        version,
      });
      return result.failure?.message ?? result.status;
    };
    expect(await getRevision("master")).toBe("success");
    expect(await getRevision("1.7.4")).toBe("TLCGet(revision) was undefined.");
  });

  it.each([
    "[{} -> Nat]",
    "[Nat -> {}]",
    "[a : {}, b : Nat]",
    "(Nat \\X {})",
    "[a : {}, b : [Nat -> {}]]",
  ])("sizes every component of %s before enumerating its power set", async (set) => {
    const definitions = `Init == x = 0\nNext == (\\A f \\in SUBSET ${set} : TRUE) /\\ x' = x`;
    const result = await check174(definitions);
    expect(result.failure?.fingerprint?.reason).toBe(
      "Attempted to compute the number of elements in the overridden value Nat.",
    );
    const current = await check({
      source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\n${definitions}\n====`,
      config: "INIT Init\nNEXT Next",
    });
    expect(current.status).toBe("success");
  });

  it("sizes every component of a set of functions as TLC 1.7.4 does", async () => {
    const getCardinality = async (version: TlcVersion) => {
      const result = await check({
        source:
          "---- MODULE M ----\nEXTENDS Naturals, FiniteSets\nVARIABLE x\nInit == x = Cardinality([Nat -> {}])\nNext == UNCHANGED x\n====",
        config: "INIT Init\nNEXT Next",
        version,
      });
      return result.failure?.message ?? result.status;
    };
    expect(await getCardinality("master")).toBe("success");
    expect(await getCardinality("1.7.4")).toMatch(
      /but it produced the following error:\nAttempted to compute the number of elements in the overridden value Nat\.$/,
    );
  });

  it.each([
    ["[i \\in {n \\in 1..4 : n # x} |-> i+x]", [2, 3, 2, 2, 2, 8, 2, 2], [0, 0, 0, 7, 9, 0, 0, 0]],
    [
      "[i \\in {n \\in 1..4 : n # x} |-> i+x][2]",
      [2, 3, 2, 2, 2, 2, 8, 2, 2],
      [0, 0, 0, 0, 0, 0, 0, 0, 0],
    ],
    ["F[2]", [2, 3, 2, 2], [0, 0, 0, 0]],
    [
      "Make(IF x=0 THEN {x,x+1} ELSE {x})",
      [2, 3, 2, 2, 2, 2, 2, 1, 1, 2],
      [0, 0, 0, 0, 2, 0, 0, 3, 2, 0],
    ],
    ["Make({n \\in 1..4 : n # x})", [2, 3, 2, 2, 2, 2, 8, 2, 2], [0, 0, 0, 0, 2, 9, 0, 0, 0]],
    [
      "MakePair(IF x=0 THEN {x,x+1} ELSE {x})",
      [2, 3, 2, 2, 2, 2, 2, 1, 1, 2],
      [0, 0, 0, 0, 2, 0, 0, 10, 5, 0],
    ],
  ])(
    "charges the function domain and skips body counts in %s",
    async (expression, counts, costs) => {
      const result = await check({
        source: [
          "---- MODULE M ----",
          "EXTENDS Naturals, TLC",
          "VARIABLE x",
          "F[i \\in 0..2] == IF i=0 THEN x ELSE 1+F[i-1]",
          "Make(S) == [i \\in {0} |-> [j \\in S |-> j]]",
          "MakePair(S) == [i \\in {0} |-> [j,k \\in S |-> j+k]]",
          "Init == x = 0",
          `Next == x < 2 /\\ PrintT(${expression}) /\\ x' = x+1`,
          "====",
        ].join("\n"),
        config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
        coverage: 1,
        version: "1.7.4",
      });
      expect(result.status).toBe("success");
      const rows = result.coverage?.relations[1].expressions;
      expect(rows?.map((row) => row.count)).toEqual(counts);
      expect(rows?.map((row) => row.cost)).toEqual(costs);
    },
  );

  it.each([
    ["S \\X {0}", 3, 2],
    ["{0} \\X S", 4, 3],
    ["S \\X S", 10, 5],
    ["[one : S, two : {0}]", 3, 2],
    ["[{0} -> S]", 3, 2],
    ["(S \\X {0}) \\X {1}", 3, 2],
    ["S \\X {}", 1, 1],
    ["{} \\X S", 0, 0],
    ["[one : S, two : {}]", 1, 1],
    ["S \\X {} \\X S", 1, 1],
    ["[(S \\X {0}) -> {0}]", 3, 2],
    ["SUBSET [a:S]", 3, 2],
    ["SUBSET [{0} -> S]", 3, 2],
    ["[(S \\X {0}) -> S]", 13, 4],
  ])(
    "charges the caller's set when a nested function draws from %s",
    async (domain, first, second) => {
      const result = await check({
        source: [
          "---- MODULE M ----",
          "EXTENDS Naturals, TLC",
          "VARIABLE x",
          `Make(S) == [i \\in {0} |-> [j \\in ${domain} |-> j]]`,
          "Init == x = 0",
          "Next == x < 2 /\\ PrintT(ToString(Make(IF x=0 THEN {x,x+1} ELSE {x}))) /\\ x' = x+1",
          "====",
        ].join("\n"),
        config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
        coverage: 1,
        version: "1.7.4",
      });
      expect(result.status).toBe("success");
      const rows = result.coverage?.relations[1].expressions;
      expect(rows?.filter((row) => row.count === 1).map((row) => row.cost)).toEqual([
        first,
        second,
      ]);
    },
  );

  it.each([
    ["m # {x}", "success", [2, 3, 2, 2]],
    ["IF x=0 THEN TRUE ELSE (1 \\div 0) = 1", "error", [2, 4, 2, 4, 2]],
  ])(
    "keeps a deferred filter out of its caller's coverage for %s",
    async (predicate, status, counts) => {
      const result = await check({
        source: [
          "---- MODULE M ----",
          "EXTENDS Naturals, TLC",
          "VARIABLE x",
          `Make(S) == [i \\in {0} |-> {m \\in S : ${predicate}}]`,
          "Init == x = 0",
          "Next == x < 2 /\\ PrintT(ToString(Make(SUBSET {x}))) /\\ x' = x+1",
          "====",
        ].join("\n"),
        config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
        coverage: 1,
        version: "1.7.4",
      });
      expect(result.status).toBe(status);
      expect(result.coverage?.relations[1].expressions.map((row) => row.count)).toEqual(counts);
    },
  );

  it("doesn't explain a set it can't enumerate", async () => {
    const result = await check174("Init == x = 0\nNext == \\E n \\in Nat : x' = n");
    expect(result.failure?.message).toContain(
      ": TLC encountered a non-enumerable quantifier bound\nNat.\nline 5, col 18 to line 5, col 20 of module M",
    );
    expect(result.failure?.message).not.toContain("infinitely many elements");
  });

  it("refuses action composition without the Java property that enables it", async () => {
    const result = await check174("Init == x = 0\nNext == (x' = x) \\cdot (x' = x)");
    expect(result.failure?.message).toMatch(
      /: The current version of TLC does not support action composition\.$/,
    );
  });

  it("blames a parameterized INSTANCE for a missing initial predicate as well", async () => {
    await expect(check174("Next == x' = x", "NEXT Next")).rejects.toThrow(
      new TlaConfigError(
        "The configuration file did not specify the initial state predicate.\nCan also be caused by trying to run TLC on a specification from\na module imported with a parameterized INSTANCE statement.",
      ),
    );
  });

  it.each([
    [1, 1],
    [2, 2],
    [4, 2],
  ])(
    "rebuilds Init only for the missing prefix of a trace ending at x = %s",
    async (limit, count) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLE x\nInit == x = 0 /\\ PrintT("init")\nNext == PrintT(<<"step",x>>) /\\ x' = x + 1\nInv == x < ${limit}\n====`,
        config: "INIT Init\nNEXT Next\nINVARIANT Inv",
        version: "1.7.4",
        coverage: 1,
      });
      expect(result.coverage?.relations[0]).toMatchObject({
        kind: "init",
        distinct: count,
        generated: count,
      });
    },
  );

  it("doesn't rebuild the trace, so it prints nothing of the states again", async () => {
    const getTraceOutput = async (version: TlcVersion) => {
      const result = await check({
        source:
          '---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLE x\nInit == x = 0 /\\ PrintT("init")\nNext == x = 5 /\\ x\' = x\n====',
        config: "INIT Init\nNEXT Next",
        version,
      });
      return result.violation?.traceOutput;
    };
    expect(await getTraceOutput("master")).toEqual(['"init"']);
    expect(await getTraceOutput("1.7.4")).toEqual([]);
  });

  it("doesn't expand a specification that applies an operator to arguments", async () => {
    const getStatus = (version: TlcVersion) =>
      check({
        source:
          "---- MODULE M ----\nVARIABLE x\nS(v) == v = 0 /\\ [][v' = v]_v\nSpec == S(x)\n====",
        config: "SPECIFICATION Spec",
        version,
      }).then((result) => result.status);
    expect(await getStatus("master")).toBe("success");
    await expect(getStatus("1.7.4")).rejects.toThrow(
      "The configuration file did not specify the initial state predicate.",
    );
  });

  const checkWholeSpec = (spec: string) =>
    check({
      source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLES x, y\nI(j) == INSTANCE N WITH k <- j\nG(a) == a = 0 /\\ y = 1 + "a"\nNext == x' = (x + 1) % 2 /\\ y' = y\n${spec}\n====\n`,
      config: "SPECIFICATION Spec\n",
      version: "1.7.4",
      loadModule: (name) =>
        name === "N"
          ? '---- MODULE N ----\nEXTENDS Integers\nCONSTANT k\nVARIABLES x, y\nInit == x = k /\\ y = k + "a"\nNext == UNCHANGED <<x, y>>\nSpec == Init /\\ [][Next]_<<x, y>>\n====\n'
          : undefined,
    });

  it.each([
    [
      "Spec == G(x) /\\ [][Next]_<<x, y>>",
      [
        "Line 7, column 9 to line 7, column 12 in M",
        "Line 5, column 9 to line 5, column 28 in M",
        "Line 5, column 9 to line 5, column 13 in M",
        "Line 5, column 18 to line 5, column 28 in M",
        "Line 5, column 22 to line 5, column 28 in M",
      ],
    ],
    [
      'Spec == (LET v == 0 IN x = v /\\ y = 1 + "a") /\\ [][Next]_<<x, y>>',
      [
        "Line 7, column 10 to line 7, column 43 in M",
        "Line 7, column 24 to line 7, column 43 in M",
        "Line 7, column 24 to line 7, column 28 in M",
        "Line 7, column 33 to line 7, column 43 in M",
        "Line 7, column 37 to line 7, column 43 in M",
      ],
    ],
    [
      "Spec == I(0)!Init /\\ [][I(0)!Next]_<<x, y>>",
      [
        "Line 7, column 9 to line 7, column 17 in M",
        "Line 4, column 1 to line 4, column 30 in M",
        "Line 5, column 9 to line 5, column 28 in N",
        "Line 5, column 9 to line 5, column 13 in N",
        "Line 5, column 18 to line 5, column 28 in N",
        "Line 5, column 22 to line 5, column 28 in N",
      ],
    ],
  ])("takes the initial predicate %j whole, as TLC 1.7.4 does", async (spec, lines) => {
    const result = await checkWholeSpec(spec);
    expect(formatCallStackLines(result)).toEqual(lines);
  });

  it.each(["Spec == I(0)!Spec", "Spec == LET v == <<x, y>> IN x = 0 /\\ y = 0 /\\ [][Next]_v"])(
    "takes the temporal formula %j whole, as TLC 1.7.4 does",
    async (spec) => {
      await expect(checkWholeSpec(spec)).rejects.toThrow(
        new TlaConfigError(
          "The configuration file did not specify the initial state predicate.\nCan also be caused by trying to run TLC on a specification from\na module imported with a parameterized INSTANCE statement.",
        ),
      );
    },
  );

  it("takes a property's LET whole, as TLC 1.7.4 does", async () => {
    const property = "P == LET v == TRUE IN [][b' # v]_b";
    expect((await checkProperty(property)).violation?.name).toBe("P");
    await expect(checkProperty(property, "1.7.4")).rejects.toThrow(
      "Temporal formulas containing actions must be of forms <>[]A or []<>A.",
    );
  });

  it("reads the level of the state it explores in a constraint", async () => {
    const getDistinctStates = async (version: TlcVersion) => {
      const result = await check({
        source:
          '---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLE x\nInit == x = 0\nNext == x\' = x + 1\nC == TLCGet("level") < 3\n====',
        config: "INIT Init\nNEXT Next\nCONSTRAINT C\nCHECK_DEADLOCK FALSE",
        version,
      });
      return result.distinctStates;
    };
    expect(await getDistinctStates("master")).toBe(2);
    expect(await getDistinctStates("1.7.4")).toBe(3);
  });

  it("reads the level of the state a VIEW rebuilds the next step from, as TLC 1.7.4's Tool#getState does", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLES x, y\nInit == x = 0 /\\ y = 0\nNext == x < 3 /\\ TLCGet(\"level\") = x + 1 /\\ x' = x + 1 /\\ y' = 1 - y\nInv == x < 3\nView == x\n====",
      config: "INIT Init\nNEXT Next\nINVARIANT Inv\nVIEW View",
      version: "1.7.4",
    });
    expect([result.status, result.violation?.trace.map((step) => step.state.x)]).toEqual([
      "invariant-violation",
      [0, 1, 2, 3],
    ]);
  });

  it("evaluates TLCGet in a temporal property before it starts the model checker", async () => {
    const checkVersion = (version: TlcVersion) =>
      check({
        source:
          '---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLE x\nInit == x = 0\nNext == x\' = 1 - x\nSpec == Init /\\ [][Next]_x\nP == <>[](x = 1 /\\ TLCGet("diameter") > 0)\n====',
        config: "SPECIFICATION Spec\nPROPERTY P",
        version,
      }).then((result) => result.status);
    expect(await checkVersion("master")).toBe("liveness-violation");
    await expect(checkVersion("1.7.4")).rejects.toThrow(
      new TlaEvaluationError(
        `${getUnexpectedException("tlc2.tool.EvalException")}TLCGet(diameter) was undefined.`,
      ),
    );
  });

  it("evaluates the arguments of a recursive temporal operator it expands", async () => {
    const getPropertyStatus = (property: string, version: TlcVersion) =>
      check({
        source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nNext == x' = 1 - x\nSpec == Init /\\ [][Next]_x\nRECURSIVE R(_)\nR(n) == IF n = 0 THEN <>(x = 1) ELSE R(n - 1)\nP == ${property}\n====`,
        config: "SPECIFICATION Spec\nPROPERTY P",
        version,
      }).then((result) => result.status);
    const stackOverflow = new TlaStackOverflowError();
    expect(await getPropertyStatus("R(2)", "master")).toBe("liveness-violation");
    await expect(getPropertyStatus("R(2)", "1.7.4")).rejects.toThrow(stackOverflow);
    await expect(getPropertyStatus("R(x)", "master")).rejects.toThrow(stackOverflow);
    await expect(getPropertyStatus("R(x)", "1.7.4")).rejects.toThrow(
      "TLC cannot handle the temporal formula line 9, col 6 to line 9, col 9 of module M",
    );
  });

  it("doesn't expect an EvalException in the values a property quantifies over", async () => {
    const error = await check({
      source:
        "---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\nInit == x = 0\nNext == x' = 1 - x\nSpec == Init /\\ [][Next]_x\nP == \\A k \\in {1 \\div 0} : <>(x = k)\n====",
      config: "SPECIFICATION Spec\nPROPERTY P",
    }).catch((innerError: unknown) => innerError);
    expect(error).toEqual(
      new TlaEvaluationError(
        `${getUnexpectedException("tlc2.tool.EvalException")}The second argument of \\div is 0.`,
      ),
    );
    expect(error instanceof Error && getExitCode(error)).toBe(255);
  });

  it.each(["1.7.4" as const, "master" as const])(
    "reports a property quantified over no values as a tautology in TLC %s",
    async (version) => {
      const result = check({
        source:
          "---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\nInit == x = 0\nNext == x' = 1 - x\nSpec == Init /\\ [][Next]_x\nP == \\A k \\in {} : <>TRUE\n====",
        config: "SPECIFICATION Spec\nPROPERTY P",
        version,
      });
      await expect(result).rejects.toThrow(
        new TlaEvaluationError("Temporal formula is a tautology (its negation is unsatisfiable)."),
      );
    },
  );

  it.each([
    [
      "1.7.4" as const,
      "\\A k \\in 0..1 : <>(2 \\in 1)",
      "TLC cannot handle the temporal formula line 7, col 6 to line 7, col 32 of module M:\nAttempted to check if the value:\n2\nis an element of the integer 1",
    ],
    [
      "1.7.4" as const,
      "\\A k \\in 0..1 : <>(1 \\div 0 = k)",
      "TLC cannot handle the temporal formula line 7, col 6 to line 7, col 37 of module M",
    ],
    [
      "master" as const,
      "\\E k \\in 0..1 : <>(2 \\in 1)",
      "TLC cannot handle the temporal formula line 7, col 6 to line 7, col 32 of module M",
    ],
    [
      "master" as const,
      "\\A k \\in 1 : <>(x = k)",
      "TLC cannot handle the temporal formula line 7, col 6 to line 7, col 27 of module M:\nTLC encountered a non-enumerable quantifier bound\n1.\n1",
    ],
  ])(
    "fails a quantified formula whose body fails in TLC %s as one it can't handle",
    async (version, property, message) => {
      const result = check({
        source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\nInit == x = 0\nNext == x' = 1 - x\nSpec == Init /\\ [][Next]_x\nP == ${property}\n====`,
        config: "SPECIFICATION Spec\nPROPERTY P",
        version,
      });
      await expect(result).rejects.toThrow(new TlaEvaluationError(message));
    },
  );

  const checkSpin = (definitions: string) =>
    check({
      source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\nRECURSIVE Spin(_)\nSpin(n) == IF n = -1 THEN 0 ELSE Spin(n + 1)\nInit == x = 0\n${definitions}\nSpec == Init /\\ [][Next]_x\n====`,
      config: "SPECIFICATION Spec\nPROPERTY Prop",
      version: "1.7.4",
    });

  it.each([
    ["the next-state relation", "Next == x' = Spin(x)\nProp == []<>(x = 0)"],
    ["a temporal property", "Next == x' = (x + 1) % 3\nProp == []<>(Spin(x) = 0)"],
  ])(
    "reports a stack overflow in %s with the behavior, where TLC 1.7.4 prints a Java stack trace",
    async (_title, definitions) => {
      const result = await checkSpin(definitions);
      expect([
        result.failure?.code,
        result.failure?.message,
        result.failure?.trace.map((step) => step.state.x),
      ]).toEqual([MESSAGE_CODE.stackOverflow, STACK_OVERFLOW_MESSAGE, [0]]);
    },
  );

  it.each([
    [
      "the next-state relation, whose replay fails again",
      "Next == x' = Spin(x)\nProp == []<>(x = 0)",
      75,
      [
        "1: <Initial predicate>\nx = 0\n",
        "The error occurred when TLC was evaluating the nested\nexpressions at the following positions:\n    The error call stack is empty.\n",
        "1 states generated, 1 distinct states found, 0 states left on queue.",
      ],
    ],
    [
      "a temporal property, whose replay succeeds",
      "Next == x' = (x + 1) % 3\nProp == []<>(IF x = 1 THEN Spin(x) = 0 ELSE TRUE)",
      255,
      [
        "1: <Initial predicate>\nx = 0\n",
        "2: <Next line 7, col 9 to line 7, col 24 of module M>\nx = 1\n",
        "3 states generated, 3 distinct states found, 1 states left on queue.",
        "The depth of the complete state graph search is 3.",
        "The average outdegree of the complete state graph is 1 (minimum is 1, the maximum 1 and the 95th percentile is 1).",
      ],
    ],
  ])(
    "replays a state after a stack overflow in %s as TLC 1.7.4's ModelChecker does",
    async (_title, definitions, exitCode, printed) => {
      const result = await checkSpin(definitions);
      const lines: string[] = [];
      printResult(
        result,
        {
          isTool: false,
          isDiffTrace: false,
          version: "1.7.4",
          print: (_code, _level, text) => lines.push(text),
          printOutput: () => {},
        },
        {
          startTime: Date.now(),
          isParsed: true,
          livenessStartTime: undefined,
          lastProgress: undefined,
        },
      );
      expect([result.failure?.exitCode, lines]).toEqual([
        exitCode,
        [STACK_OVERFLOW_MESSAGE, "The behavior up to this point is:", ...printed],
      ]);
    },
  );

  it('locates the definition of :> in TLC 1.7.4\'s TLC, which has no note on TLCGet("all"), as SANY 1.7.4 does', async () => {
    await expect(
      check({
        source:
          "---- MODULE M ----\nEXTENDS TLC\na :> b == a\nVARIABLE x\nInit == x = 0\nNext == x' = x\n====",
        config: "INIT Init\nNEXT Next",
        version: "1.7.4",
      }),
    ).rejects.toMatchObject({
      sany: {
        warnings: [
          {
            location: "line 3, col 1 to line 3, col 11 of module M",
            message:
              "Multiple declarations or definitions for symbol :>.  \nThis duplicates the one at line 78, col 1 to line 78, col 27 of module TLC.",
          },
        ],
      },
    });
  });
});
