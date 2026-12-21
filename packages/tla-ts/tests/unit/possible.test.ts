import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { check, parseConfig, TlaConfigError, TlaEvaluationError } from "../../src";
import { UNEXPECTED_EXCEPTION } from "../../src/errors";

const DIRECTORY = join(import.meta.dirname, "../fixtures/possible");

const NEVER_WITNESSED =
  "was never witnessed.\nOthers may be unwitnessed too; only witnessed predicates appear with a\nnon-zero count in the record printed above.\nSee https://explain.tlapl.us/possible-conditions for additional details.";

const checkPossible = async (configName: string) => {
  const config = parseConfig(readFileSync(join(DIRECTORY, `${configName}.cfg`), "utf8"));
  config.checkDeadlock = false;
  const result = await check({
    source: readFileSync(join(DIRECTORY, "PossibleFail.tla"), "utf8"),
    config,
  });
  return [result.status, result.violation?.message, result.violation?.counts];
};

const checkModule = (body: string, config: string, workers = 1) =>
  check({
    source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nNext == x' = (x + 1) % 3\n${body}\n====`,
    config: `INIT Init\nNEXT Next\n${config}`,
    workers,
  });

describe("_POSSIBLE matches TLC", () => {
  it("names the first unwitnessed predicate with its location and prints the counts", async () => {
    expect(
      await Promise.all(
        [
          "PossibleFailStateTest",
          "PossibleFailActionTest",
          "PossibleFailMixedTest",
          "PossibleFailNoTransTest",
        ].map(checkPossible),
      ),
    ).toEqual([
      [
        "postcondition-violation",
        `The _POSSIBLE predicate Unreachable at line 12, col 16 to line 12, col 20 of module PossibleFail ${NEVER_WITNESSED}`,
        "[Unreachable |-> 0]",
      ],
      [
        "postcondition-violation",
        `The _POSSIBLE predicate BigJump at line 16, col 15 to line 16, col 24 of module PossibleFail ${NEVER_WITNESSED}`,
        "[BigJump |-> 0]",
      ],
      [
        "postcondition-violation",
        `The _POSSIBLE predicate Unreachable at line 12, col 16 to line 12, col 20 of module PossibleFail ${NEVER_WITNESSED}`,
        "[AtOne |-> 1, AllDone |-> 1, Unreachable |-> 0, WrapAround |-> 1, BigJump |-> 0]",
      ],
      [
        "postcondition-violation",
        `The _POSSIBLE predicate BigJump at line 16, col 15 to line 16, col 24 of module PossibleFail ${NEVER_WITNESSED}`,
        "<<>>",
      ],
    ]);
  });

  it("prints the counts in the order of the definitions", async () => {
    const body = "Zeta == x = 5\nAlpha == x = 6\nMid == x = 7";
    expect((await checkModule(body, "_POSSIBLE Mid Alpha Zeta")).violation?.counts).toBe(
      "[Zeta |-> 0, Alpha |-> 0, Mid |-> 0]",
    );
  });

  it("counts an initial state's witness once with -workers 2, where TLC counts it once per worker", async () => {
    const result = await checkModule("Zero == x = 0\nNever == x = 5", "_POSSIBLE Zero Never", 2);
    expect([result.status, result.violation?.message, result.violation?.counts]).toEqual([
      "postcondition-violation",
      `The _POSSIBLE predicate Never at line 7, col 10 to line 7, col 14 of module M ${NEVER_WITNESSED}`,
      "[Zero |-> 2, Never |-> 0]",
    ]);
  });

  it("counts a witness once where the behavior graph expands a state again, where TLC's TableauLiveChecker evaluates _Track again and prints [Idle |-> 5, Moves |-> 3, Never |-> 0]", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS TLC\nVARIABLES active, detected\nvars == <<active, detected>>\nInit == active = FALSE /\\ detected = FALSE\nDetect == ~active /\\ detected' = TRUE /\\ UNCHANGED active\nSpec == Init /\\ [][Detect]_vars\nQuiescence == [](~active => []~active)\nLive == ~active ~> detected\nIdle == ~active\nMoves == detected' # detected\nNever == active\n====",
      config: "SPECIFICATION Spec\nPROPERTIES Quiescence Live\n_POSSIBLE Idle Moves Never",
    });
    expect([result.status, result.violation?.unwitnessed?.counts]).toEqual([
      "liveness-violation",
      "[Idle |-> 3, Moves |-> 1, Never |-> 0]",
    ]);
  });

  it("pretty-prints the counts _PrintCounts and _CheckName print, as TLC's PrintT does", async () => {
    const lines: string[] = [];
    const result = await check({
      source:
        '---- MODULE M ----\nEXTENDS Naturals, TLC, _Possible\nVARIABLE x\nInit == x = 0\nNext == x\' = (x + 1) % 3 /\\ _Track(x = 1, "ReachesTheFirstLongState") /\\ _Track(x = 2, "ReachesTheSecondLongState") /\\ _Track(x = 7, "ReachesTheThirdLongStateNever")\nPost == _PrintCounts /\\ _CheckName("ReachesTheThirdLongStateNever")\n====',
      config: "INIT Init\nNEXT Next\nPOSTCONDITION Post",
      onPrint: (text) => lines.push(text),
    });
    const counts =
      "[ ReachesTheFirstLongState |-> 1,\n  ReachesTheSecondLongState |-> 1,\n  ReachesTheThirdLongStateNever |-> 0 ]";
    expect([result.status, lines]).toEqual(["postcondition-violation", [counts, counts]]);
  });

  it("checks _POSSIBLE after a violation without changing its status", async () => {
    const result = await checkModule(
      "Unreachable == x = 5\nInv == x < 2",
      "_POSSIBLE Unreachable\nINVARIANT Inv",
    );
    expect([result.status, result.violation?.unwitnessed]).toEqual([
      "invariant-violation",
      {
        name: "Unreachable",
        code: 2780,
        message: `The _POSSIBLE predicate Unreachable at line 6, col 16 to line 6, col 20 of module M ${NEVER_WITNESSED}`,
        counts: "[Unreachable |-> 0]",
      },
    ]);
  });

  it("locates a parenthesized _POSSIBLE or POSTCONDITION at the expression inside the parentheses, as SANY does", async () => {
    const source =
      '---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLE x\nInit == x = 0\nNext == x\' = (x + 1) % 3\nPost == ((TLCGet("level") < 0))\nPoss == (x = 5)\n====';
    const results = await Promise.all(
      ["POSTCONDITION Post", "_POSSIBLE Poss"].map((line) =>
        check({ source, config: `INIT Init\nNEXT Next\n${line}` }),
      ),
    );
    expect(results.map((result) => result.violation?.message)).toEqual([
      "Postcondition Post at line 6, col 11 to line 6, col 29 of module M is false.",
      `The _POSSIBLE predicate Poss at line 7, col 10 to line 7, col 14 of module M ${NEVER_WITNESSED}`,
    ]);
  });

  it.each(["Poss <- Poss2", "Poss <- [M] Poss2"])(
    "names the definition %s substitutes for an unwitnessed _POSSIBLE predicate, as TLC does for a plain <-",
    async (override) => {
      const result = await checkModule(
        "Poss == x = 1\nPoss2 == x = 5",
        `_POSSIBLE Poss\nCONSTANT ${override}`,
      );
      expect([result.violation?.message, result.violation?.counts]).toEqual([
        `The _POSSIBLE predicate Poss2 at line 7, col 10 to line 7, col 14 of module M ${NEVER_WITNESSED}`,
        "[Poss |-> 0]",
      ]);
    },
  );

  it("checks a POSTCONDITION after a violation without changing its status", async () => {
    const result = await check({
      source:
        '---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLE x\nInit == x = 0\nNext == x < 2 /\\ x\' = x + 1\nNever == TLCGet("level") < 0\nInv == x < 1\n====',
      config: "INIT Init\nNEXT Next\nPOSTCONDITION Never\nINVARIANT Inv",
    });
    expect([result.status, result.violation?.postcondition]).toEqual([
      "invariant-violation",
      {
        name: "Never",
        code: 2404,
        message: "Postcondition Never at line 6, col 10 to line 6, col 28 of module M is false.",
      },
    ]);
  });

  it("rejects a constant POSTCONDITION after the run, without TLC's crash, and skips it after a violation", async () => {
    await expect(checkModule("Never == FALSE", "POSTCONDITION Never")).rejects.toThrow(
      new TlaEvaluationError("The post condition Never cannot be a constant."),
    );
    const violated = await checkModule(
      "Never == FALSE\nInv == x < 2",
      "POSTCONDITION Never\nINVARIANT Inv",
    );
    expect([violated.status, violated.violation?.postcondition]).toEqual([
      "invariant-violation",
      undefined,
    ]);
  });

  it.each([
    "F(p) == x = 1\nH == F(x')",
    "H == LET A == x' = x IN x = 1",
    "F(p) == x = 1\nH == F([]TRUE)",
    "G(Op(_)) == x = 1\nK(a) == x' = a\nH == G(K)",
    "H == LET A == []TRUE IN x = 1",
  ])(
    "witnesses %j in a terminal state, as TLC tracks a predicate SANY levels as a state predicate",
    async (body) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nNext == x = 0 /\\ x' = 1\n${body}\n====`,
        config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE\n_POSSIBLE H",
      });
      expect(result.status).toBe("success");
    },
  );

  it.each([
    ["x = 0", 1, 0],
    ["x = 1", 2, 1],
    ["x' = 1", 2, 1],
  ])(
    "stops at a _POSSIBLE predicate that fails where %s, as TLC stops at the constraint that tracks it",
    async (condition, generatedStates, distinctStates) => {
      const result = await checkModule(
        `Bad == ${condition} => CHOOSE v \\in {} : TRUE`,
        "_POSSIBLE Bad",
      );
      expect([
        result.failure?.exitCode,
        [result.generatedStates, result.distinctStates, result.queuedStates],
        result.outDegrees,
      ]).toEqual([75, [generatedStates, distinctStates, 0], undefined]);
    },
  );

  it.each([
    ["x .. 1", "", "a set of the form i..j", 1, 0],
    ["x' + 1", UNEXPECTED_EXCEPTION, "an integer", 2, 1],
  ])(
    "reports a _POSSIBLE predicate %s as the non-boolean condition of the IF in _Possible's _Track, as TLC does",
    async (value, prefix, kind, generatedStates, distinctStates) => {
      const result = await checkModule(`Bad == ${value}`, "_POSSIBLE Bad");
      expect([
        result.failure?.exitCode,
        result.failure?.message,
        [result.generatedStates, result.distinctStates],
      ]).toEqual([
        75,
        `${prefix}A non-boolean expression (${kind}) was used as the condition of an IF.\nline 12, col 9 to line 17, col 31 of module _Possible`,
        [generatedStates, distinctStates],
      ]);
    },
  );

  it.each([
    ["", "Naturals"],
    ["_POSSIBLE Seen", "Integers"],
  ])(
    "applies the arithmetic Java method of the module a config of %s loads, as TLC's _Possible instances TLCExt, which extends Integers",
    async (config, module) => {
      const result = await check({
        source:
          "---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nNext == x' = (x <= 2) % 3\nSeen == x = 2\n====",
        config: `INIT Init\nNEXT Next\n${config}`,
      });
      expect(result.failure?.message).toContain(
        `public static tlc2.value.impl.IntValue tlc2.module.${module}.Mod(tlc2.value.impl.IntValue,tlc2.value.impl.IntValue)`,
      );
    },
  );

  it("rejects predicates TLC cannot track", async () => {
    const body = "AtOne == x = 1\nConstant == TRUE\nArgument(n) == x = n\nTemporal == <>(x = 1)";
    const cases = [
      [
        "Undefined",
        "The possible Undefined specified in the configuration file\nis not defined in the specification.",
      ],
      [
        "x",
        "The possible x specified in the configuration file\nis not defined in the specification.",
      ],
      ["Constant", "The possible Constant cannot be a constant."],
      ["Argument", "TLC requires possible not to take any argument, but one was given: Argument"],
      [
        "Temporal",
        "The possible of Temporal is equal to a temporal formula; only state- and action-level predicates are supported",
      ],
      [
        "AtOne AtOne",
        "Parsing or semantic analysis failed._POSSIBLE: semantic analysis of generated module failed",
      ],
      [
        "AtOne AtOne Undefined",
        "The possible Undefined specified in the configuration file\nis not defined in the specification.",
      ],
    ];
    for (const [possible, message] of cases) {
      await expect(checkModule(body, `_POSSIBLE ${possible}`)).rejects.toThrow(
        new TlaConfigError(message),
      );
    }
  });
});
