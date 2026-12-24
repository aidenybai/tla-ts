import { describe, expect, it } from "vite-plus/test";
import { check } from "../../src/parallel";

const STATISTICS =
  "---- MODULE Statistics ----\nEXTENDS Naturals\nChiSquare(expected, actual, alpha) == TRUE\n====";

const printChiSquare = async (args: string) => {
  const prints: string[] = [];
  const result = await check({
    source: `---- MODULE M ----\nEXTENDS Integers, TLC, Statistics\nASSUME PrintT(ChiSquare(${args}))\n====`,
    config: "",
    loadModule: (name) => (name === "Statistics" ? STATISTICS : undefined),
    overriddenModules: new Set(["Statistics"]),
    onPrint: (text) => prints.push(text),
  });
  return [...prints, ...(result.violation ? [result.violation.message] : [])].join("\n");
};

describe("check runs CommunityModules' ChiSquare in Java when its jar is on the class path, as TLC does", () => {
  it.each([
    ['<<10, 10, 10>>, <<1, 28, 1>>, "0.05"', "FALSE"],
    ['<<10, 10, 10>>, <<9, 11, 10>>, "0.05"', "TRUE"],
    ['[a |-> 1, b |-> 9], [b |-> 1, a |-> 9], "0.05"', "FALSE"],
    ['(3 :> 1 @@ 1 :> 9), <<9, 1>>, "0.05"', "TRUE"],
    ['<<1000000, 2>>, <<1, 2000000000>>, "0.05"', "FALSE"],
    ['[i \\in 1..40 |-> 10], [i \\in 1..40 |-> 10 + (i % 7)], "5e-2"', "TRUE"],
    ['[i \\in 1..40 |-> 10], [i \\in 1..40 |-> 10 + i], "0x1p-5"', "FALSE"],
  ])("tests %s", async (args, expected) => {
    expect(await printChiSquare(args)).toBe(expected);
  });

  it.each([
    ['<<1, 2>>, <<1, 2>>, "0.6"', "level 0.6, must be between 0 and 0.5"],
    ['<<1, 2>>, <<1, 2>>, "12345.678"', "level 12,345.678, must be between 0 and 0.5"],
    ['<<1, 2>>, <<1, 2>>, "x"', 'For input string: "x"'],
    ['<<1, 2>>, <<1, 2>>, ""', "empty String"],
    ['<<1>>, <<1>>, "0.05"', "shape (0)"],
    ['<<1, 2>>, <<1, 2, 3>>, "0.05"', "2 != 3"],
    ['<<0, 2>>, <<1, 2>>, "0.05"', "0 is smaller than, or equal to, the minimum (0)"],
    ['<<1, 2000>>, <<1, -2000>>, "0.05"', "-2,000 is smaller than the minimum (0)"],
    ["<<1, 2>>, <<1, 2>>, 5", "representing a double in (0, .5], but instead it is:\n5"],
  ])("reports the invalid arguments %s", async (args, expected) => {
    expect((await printChiSquare(args)).endsWith(expected)).toBe(true);
  });

  it("rejects the significance level NaN, with which TLC passes every distribution", async () => {
    expect(await printChiSquare('<<10, 10>>, <<1, 99>>, "NaN"')).toContain(
      "out of bounds significance level NaN, must be between 0 and 0.5",
    );
  });

  it("reports an argument that isn't a function, where TLC throws a NullPointerException", async () => {
    expect(await printChiSquare('<<1, 2>>, 5, "0.05"')).toBe(
      "The second argument of ChiSquare should be a function, but instead it is:\n5",
    );
  });

  it("charges the counts it converts in the coverage", async () => {
    const result = await check({
      source: `---- MODULE M ----
EXTENDS Naturals, Statistics
VARIABLE x
Init == x = <<0, 0, 0>>
Next == x[1] < 2 /\\ x' = [x EXCEPT ![1] = @ + 1]
Inv == ChiSquare(<<3, 3, 3>>, x, "0.05")
====`,
      config: "INIT Init\nNEXT Next\nINVARIANT Inv\nCHECK_DEADLOCK FALSE",
      loadModule: (name) => (name === "Statistics" ? STATISTICS : undefined),
      overriddenModules: new Set(["Statistics"]),
      coverage: 1,
    });
    expect(
      result.coverage?.relations
        .flatMap((relation) => relation.expressions)
        .filter((covered) => covered.cost > 0)
        .map((covered) => `${covered.location}: ${covered.count}:${covered.cost}`),
    ).toEqual([
      "line 4, col 13 to line 4, col 23 of module M: 1:3",
      "line 6, col 18 to line 6, col 28 of module M: 3:9",
    ]);
  });
});
