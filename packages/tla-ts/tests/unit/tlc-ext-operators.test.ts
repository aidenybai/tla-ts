import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { check, TlaConfigError } from "../../src";
import { UNEXPECTED_EXCEPTION } from "../../src/errors";
import { createCliHarness } from "./cli-harness";

const cli = createCliHarness();

const TLC_EVAL2_ERROR =
  "Attempted to apply the operator overridden by the Java method\npublic static tlc2.value.impl.Value tlc2.module.TLCExt.tlcEval2(tlc2.tool.impl.Tool,tla2sany.semantic.ExprOrOpArgNode[],tlc2.util.Context,tlc2.tool.TLCState,tlc2.tool.TLCState,int,tlc2.tool.coverage.CostModel),\nbut it produced the following error:\n";

const DIRECTORY = join(import.meta.dirname, "../fixtures/tlc-ext");

const checkFixture = async (name: string, configName = name) => {
  const printed: string[] = [];
  const result = await check({
    source: readFileSync(join(DIRECTORY, `${name}.tla`), "utf8"),
    config: readFileSync(join(DIRECTORY, `${configName}.cfg`), "utf8"),
    onPrint: (text) => printed.push(text),
  });
  return { ...result, printed };
};

const checkModule = (body: string, config: string) =>
  check({
    source: `---- MODULE M ----\nEXTENDS Naturals, TLCExt\nVARIABLE x\n${body}\n====`,
    config,
  });

describe("TLCExt operators match TLC", () => {
  it("prints the string and both values when AssertEq fails", async () => {
    const result = await checkFixture("AssertEq");
    expect(result.status).toBe("success");
    expect(result.printed).toEqual([
      '"Assertion failed"',
      "1",
      "0",
      '"Assertion failed"',
      "2",
      "0",
    ]);
  });

  it("reports the unassigned variables when Trace has no state", async () => {
    const result = await checkFixture("TraceAssume");
    expect(result.status).toBe("assumption-violation");
    expect(result.violation?.message).toBe(
      "Attempted to apply the operator overridden by the Java method\npublic static tlc2.value.impl.TupleValue tlc2.module.TLCExt.getTrace(tlc2.tool.impl.Tool,tla2sany.semantic.ExprOrOpArgNode[],tlc2.util.Context,tlc2.tool.TLCState,tlc2.tool.TLCState,int,tlc2.tool.coverage.CostModel) throws java.io.IOException,\nbut it produced the following error:\nIn evaluating TLCExt!Trace, the state is not completely specified yet (variables x, y undefined).",
    );
  });

  it("picks every seen successor without asking", async () => {
    const result = await checkFixture("Pick", "PickSeen");
    expect(result.status).toBe("success");
    expect([result.generatedStates, result.distinctStates, result.depth]).toEqual([4, 3, 3]);
  });

  it("takes PickSuccessor without a complete successor state for TRUE", async () => {
    expect((await checkFixture("Pick", "PickIncomplete")).status).toBe("success");
  });

  it("asks about an unseen successor and finds standard input at its end", async () => {
    const printed: string[] = [];
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Naturals, TLCExt\nVARIABLE x\nInit == x = 0\nNext == x' = (x + 1) % 3\nAsk == PickSuccessor(x' # 1)\n====",
      config: "INIT Init\nNEXT Next\nACTION_CONSTRAINT Ask",
      onPrint: (text) => printed.push(text),
    });
    expect(result.status).toBe("error");
    expect(result.failure?.message).toBe(
      "PickSuccessor reached the end of standard input without an answer whether to extend the behavior.",
    );
    expect(printed[0]).toBe(
      'Extend behavior of length 1 with a "Next" step [<Action line 5, col 9 to line 5, col 24 of module M>]? (Yes/no/explored/states/diff):',
    );
  });

  it("names the action of each successor it asks about in a depth-first search", () => {
    const ask = (line: number) =>
      `Extend behavior of length 1 with a "Next" step [<Action line ${line}, col 12 to line ${line}, col 45 of module PickAsk>]? (Yes/no/explored/states/diff):`;
    const result = cli.runCliWith("tlc-ext", ["-dfid", "2", "PickAsk.tla"], "y\nn\n");
    expect(result.stdout.split("\n").filter((line) => line.startsWith("Extend"))).toEqual([
      ask(8),
      ask(9),
    ]);
  });

  it("requires a string literal as the message of AssertError", async () => {
    const result = await checkModule(
      'Message == "x"\nASSUME AssertError(Message, 1 \\div 0)\nInit == x = 0\nNext == x\' = x',
      "INIT Init\nNEXT Next",
    );
    expect(result.status).toBe("assumption-violation");
    expect(result.violation?.message).toContain(
      "In computing AssertError, a non-string expression (line 5, col 20 to line 5, col 26 of module M) was used as the err of an AssertError(err, exp).",
    );
  });

  it("compares AssertError's message with the error's, which holds its code under -tool", async () => {
    const results = await Promise.all(
      [false, true].map((isTool) =>
        check({
          source:
            '---- MODULE M ----\nEXTENDS Naturals, TLCExt\nASSUME AssertError("The second argument of \\\\div is 0.", 1 \\div 0)\n====',
          config: "",
          isTool,
        }),
      ),
    );
    expect(results.map((result) => result.status)).toEqual(["success", "assumption-violation"]);
  });

  it.each(['AssertError("wrong", Head(<<>>))', "TLCCache(FALSE, {})"])(
    "evaluates a constant invariant of %s as it starts, as TLC does",
    async (expression) => {
      await expect(
        check({
          source: `---- MODULE M ----\nEXTENDS Integers, Sequences, TLC, TLCExt\nVARIABLE x\nInv == ${expression}\nInit == x = 0\nNext == x < 2 /\\ x' = x + 1\n====`,
          config: "INIT Init\nNEXT Next\nINVARIANT Inv",
        }),
      ).rejects.toThrow(new TlaConfigError("The invariant of Inv is equal to FALSE"));
    },
  );

  it.each(["S", "<<S>>", "{S, {7}}", "[a |-> S]"])(
    'searches S == {2, 0} for "b" by halves after TLCCache hashes the closure %s, as TLC fingerprints it',
    async (closure) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS FiniteSets, TLCExt\nASSUME LET S == {2, 0} IN (TLCCache(Cardinality({1}), ${closure}) = 1) /\\ "b" \\in S\n====`,
        config: "",
      });
      expect(result.violation?.message).toBe('Attempted to compare string "b" with non-string:\n2');
    },
  );

  it("fails TLCCache on a closure that TLC can't fingerprint", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Naturals, FiniteSets, TLCExt\nASSUME TLCCache(Cardinality({1}), Nat) = 1\n====",
      config: "",
    });
    expect(result.violation?.message).toBe(
      `${TLC_EVAL2_ERROR}TLC has found a state in which the value of a variable contains Nat`,
    );
  });

  it.each([
    ['{1, "a"}', 'Attempted to compare string "a" with non-string:\n1'],
    ["Nat", "TLC has found a state in which the value of a variable contains Nat"],
  ])(
    "fails TLCCache on the constant %s, which TLC's tlcEval2 initializes before it caches it",
    async (expression, message) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals, TLCExt\nASSUME 1 \\in TLCCache(${expression}, {})\n====`,
        config: "",
      });
      expect(result.violation?.message).toBe(`${TLC_EVAL2_ERROR}${message}`);
    },
  );

  it("leaves the closure of an action-level TLCCache unevaluated, as TLC's TLA+ definition does", async () => {
    const result = await checkModule(
      "Init == x = 0\nNext == x < 2 /\\ TLCCache(x' = x + 1, 1 \\div 0)",
      "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
    );
    expect([result.failure?.message, result.failure?.exitCode]).toEqual([
      `${UNEXPECTED_EXCEPTION}${TLC_EVAL2_ERROR}In evaluation, the identifier x is either undefined or not an operator.\nline 5, col 27 to line 5, col 27 of module M`,
      75,
    ]);
  });

  it("returns the value of TLCCache of a numeral or a string, where TLC's tlcEval2 fails to cast the value TLC keeps on the literal", async () => {
    const result = await check({
      source:
        '---- MODULE M ----\nEXTENDS TLCExt\nASSUME TLCCache(1, {}) = 1 /\\ TLCCache("a", {}) = "a"\n====',
      config: "",
    });
    expect(result.status).toBe("success");
  });

  it("reads the register each time a constant definition calls TLCGetOrDefault, where TLC keeps the default it read as it started", async () => {
    const printed: string[] = [];
    await check({
      source:
        "---- MODULE M ----\nEXTENDS Naturals, TLC, TLCExt\nVARIABLE x\nC == TLCGetOrDefault(1, 0)\nInit == x = 0\nNext == x < 2 /\\ TLCSet(1, x + 5) /\\ PrintT(C) /\\ x' = x + 1\n====",
      config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
      onPrint: (text) => printed.push(text),
    });
    expect(printed).toEqual(["5", "6"]);
  });

  it("sets a named register each time a constant definition calls TLCSet, where TLC drops the write as it starts", async () => {
    const printed: string[] = [];
    await check({
      source:
        '---- MODULE M ----\nEXTENDS Naturals, TLC, TLCExt\nVARIABLE x\nC == TLCSet("s:k", 7)\nInit == x = 0 /\\ C\nNext == x < 2 /\\ PrintT(TLCGetOrDefault("s:k", 0)) /\\ x\' = x + 1\n====',
      config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
      onPrint: (text) => printed.push(text),
    });
    expect(printed).toEqual(["7", "7"]);
  });

  it("stops checking when TLCGetAndSet sets the exit key", async () => {
    const result = await checkModule(
      'Init == x = 0\nNext == x < 5 /\\ x\' = x + 1 /\\ (x = 2 => TLCGetAndSet("exit", LAMBDA old, new : new, TRUE, FALSE) = FALSE)',
      "INIT Init\nNEXT Next",
    );
    expect(result.status).toBe("success");
    expect([result.generatedStates, result.distinctStates, result.queuedStates]).toEqual([4, 4, 1]);
  });

  it("evaluates a function definition of the root module that TLCEvalDefinition names", async () => {
    const result = await checkModule(
      'f[n \\in {1, 2}] == n * 2\nInit == x = TLCEvalDefinition("f")\nNext == UNCHANGED x\nInv == x = <<2, 4>>',
      "INIT Init\nNEXT Next\nINVARIANT Inv",
    );
    expect(result.status).toBe("success");
  });

  it("evaluates a constant definition with TLCEvalDefinition at each use, not as it starts", async () => {
    const printed: string[] = [];
    await check({
      source:
        '---- MODULE M ----\nEXTENDS Naturals, TLC, TLCExt\nVARIABLE x\nD == PrintT("d")\nC == TLCEvalDefinition(IF PrintT("arg") THEN "D" ELSE "D")\nInit == x = 0\nNext == x < 2 /\\ C /\\ x\' = x + 1\n====',
      config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
      onPrint: (text) => printed.push(text),
    });
    expect(printed).toEqual(['"d"', '"arg"', '"d"', '"arg"', '"d"']);
  });
});
