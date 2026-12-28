import { describe, expect, it } from "vite-plus/test";
import { check } from "../../src";
import { formatCallStackLines } from "./check-harness";

const checkAssumption = (assumption: string) =>
  check({
    source: `---- MODULE M ----\nEXTENDS Integers, FiniteSets, TLC\nASSUME ${assumption}\n====`,
    config: "",
  });

describe("Any matches TLC", () => {
  it("contains every value", async () => {
    const result = await checkAssumption(
      '1 \\in Any /\\ "a" \\in Any /\\ {} \\in Any /\\ {1} \\subseteq Any /\\ ~IsFiniteSet(Any) /\\ ToString(<<Any>>) = "<<ANY>>"',
    );
    expect(result.status).toBe("success");
  });

  it.each(["Any = Any", "{Any} = {Any}", "<<Any>> = <<Any>>", "Any \\in {Any}"])(
    "fails to compare %s",
    async (assumption) => {
      const result = await checkAssumption(assumption);
      expect(result.status).toBe("assumption-violation");
      expect(result.violation?.message).toBe("Attempted to compare ANY with the value\nANY");
    },
  );

  it.each([
    ["Any = {1}", "Attempted to compare overridden value ANY with non-overridden value:\n{1}"],
    ["Any = Nat", "Attempted to compare ANY with the value\nNat"],
    ["{1} = Any", "Attempted to check equality of the set {1} with the value:\nANY"],
    ["Nat = Any", "Attempted to compare Nat with the value\nANY"],
    [
      "Any = <<7, 1>>",
      "Attempted to compare overridden value ANY with non-overridden value:\n<<7, 1>>",
    ],
    [
      "Any = [a |-> 1]",
      "Attempted to compare overridden value ANY with non-overridden value:\n[a |-> 1]",
    ],
    [
      "Any = [i \\in {3} |-> 1]",
      "Attempted to compare overridden value ANY with non-overridden value:\n(3 :> 1)",
    ],
    ["{{}, Any} = {}", "Attempted to compare overridden value ANY with non-overridden value:\n{}"],
    ["Cardinality({Any, Nat}) = 2", "Attempted to compare Nat with the value\nANY"],
    [
      "Cardinality({<<Any>>, <<{}>>}) = 2",
      "Attempted to apply the operator overridden by the Java method\npublic static tlc2.value.impl.IntValue tlc2.module.FiniteSets.Cardinality(tlc2.value.impl.Value),\nbut it produced the following error:\nAttempted to compare the set {} with the value:\nANY",
    ],
  ])("fails to check %s for equality like TLC's Java classes", async (assumption, message) => {
    const result = await checkAssumption(assumption);
    expect(result.status).toBe("assumption-violation");
    expect(result.violation?.message).toBe(message);
  });

  it.each(["<<7, {}>>", "[a |-> 7]", "{2}"])(
    "skips the step to %s as it rebuilds the step to ANY, as TLC's Tool#getState does",
    async (value) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS TLC, Integers\nVARIABLE x\nInit == x = 0\nA == PrintT("a") /\\ x = 0 /\\ x' = ${value}\nH == PrintT("h") /\\ x = 0 /\\ x' = Any\nNext == A \\/ H\n====`,
        config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
      });
      expect(result.failure?.traceFailure?.output).toEqual(['"a"', '"h"']);
      expect(result.failure?.traceFailure?.message).toMatch(
        /tlc2\.tool\.EvalException\n: Attempted to compare ANY with the value\nANY$/,
      );
    },
  );

  it.each([
    ["[{Any} -> {1, 2}] # {}", [63, 62, 57], 75],
    ["[a : {Any}, b : {1, 2}] # {}", [69, 68, 63], 75],
    ["{Any} \\X {1, 2} # {}", [61, 60, 55], 75],
    ["{} # [{Any} -> {1, 2}]", [63, 62, 42], 75],
    ["[{Any} -> {1, 2}] \\cup {} # {}", [71, 70, 65], 75],
    ["\\E f \\in [{Any} -> {1, 2}] : f[Any] = 2", [80, 79], 255],
  ])(
    "compares the elements holding ANY of the product %s converts, as TLC's SetEnumValue#normalize sorts them",
    async (expression, ends, exitCode) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers, TLC, FiniteSets, Sequences, Bags\nCONSTANT M1, M2\nVARIABLE x\nInit == x = 0\nNext == x' = x /\\ PrintT("n") /\\ PrintT(${expression})\n====`,
        config: "CONSTANT M1 = M1\nCONSTANT M2 = M2\nINIT Init\nNEXT Next",
      });
      const getLine = (start: number, end: number) =>
        `Line 6, column ${start} to line 6, column ${end} in M`;
      expect([
        result.failure?.fingerprint?.reason ?? result.failure?.message,
        formatCallStackLines(result),
        result.failure?.exitCode,
      ]).toEqual([
        "Attempted to compare ANY with the value\nANY",
        [
          getLine(9, ends[0]),
          getLine(9, 29),
          getLine(9, 14),
          getLine(34, ends[0]),
          ...ends.slice(1).map((end) => getLine(41, end)),
        ],
        exitCode,
      ]);
    },
  );
});
