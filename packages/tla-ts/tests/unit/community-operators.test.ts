import { describe, expect, it } from "vite-plus/test";
import { formatCallStackLines } from "./check-harness";
import {
  checkOverridden,
  createJavaError,
  getInitCoverage,
  getNextCoverage,
  OVERRIDDEN_MODULES,
  printOverridden,
  printWithoutCoverage,
} from "./override-harness";

const FINITE_SETS = "FiniteSetsExt, TLC, TLCExt, Integers, Sequences, FiniteSets";
const BAGS = "BagsExt, Bags, TLC, Integers, Sequences, FiniteSets";
const COMBINATORICS = "Combinatorics, TLC, Integers, Sequences";
const DYADIC_RATIONALS = "DyadicRationals, TLC, Integers";
const GRAPHS = "Graphs, TLC, Integers";
const UNDIRECTED_GRAPHS = "UndirectedGraphs, TLC, Integers";

describe("Quantify overridden in Java, as TLC does", () => {
  it.each([
    ["Quantify({1, 2, 3}, LAMBDA a : a > 1)", "2"],
    ["Quantify(1..5, LAMBDA a : a % 2 = 1)", "3"],
    ["Quantify(SUBSET {1, 2}, LAMBDA a : 1 \\in a)", "2"],
    ["Quantify({q \\in 1..9 : q < 3}, LAMBDA a : TRUE)", "2"],
    ["Quantify([{1, 2} -> {3, 4}], LAMBDA f : f[1] = 3)", "2"],
    ["Quantify({1} \\cup {1, 2}, LAMBDA a : TRUE)", "2"],
    ["Quantify(kSubset(2, 1..4), LAMBDA a : 1 \\in a)", "3"],
    ["Quantify({<<2>>, <<1, 2>>}, LAMBDA a : PrintT(a))", "<<2>>\n<<1, 2>>\n2"],
  ])("counts the elements of %s", async (expression, expected) => {
    expect(await printOverridden(FINITE_SETS, expression)).toBe(expected);
  });

  it.each([
    [
      "Quantify({1, 2}, LAMBDA a : a)",
      "The second argument of Quantify should be a boolean-valued operator, but instead it is:\n<Operator LAMBDA>",
    ],
    [
      "Quantify(3, LAMBDA a : a > 1)",
      "The first argument of Quantify should be a set, but instead it is:\n3",
    ],
    [
      "Quantify(<<1, 2>>, LAMBDA a : a > 1)",
      "The first argument of Quantify should be a set, but instead it is:\n<<1, 2>>",
    ],
    [
      "Quantify(Nat, LAMBDA a : a > 1)",
      "The first argument of Quantify should be a set, but instead it is:\nNat",
    ],
    [
      'Quantify({1, "a"}, LAMBDA a : a > 1)',
      createJavaError(
        "Value tlc2.overrides.FiniteSetsExt.quantify(tlc2.value.impl.Value,tlc2.value.impl.OpValue)",
        'Attempted to compare string "a" with non-string:\n1',
      ),
    ],
    [
      'Quantify({"a", "b"}, LAMBDA a : a > 1)',
      'The first argument of > should be an integer, but instead it is:\n"a"',
    ],
    [
      "Quantify({q \\in Nat : q < 3}, LAMBDA a : a > 1)",
      createJavaError(
        "Value tlc2.overrides.FiniteSetsExt.quantify(tlc2.value.impl.Value,tlc2.value.impl.OpValue)",
        "Attempted to enumerate { x \\in S : p(x) } when S:\nNat\nis not enumerable",
      ),
    ],
    [
      "Quantify(SUBSET Nat, LAMBDA a : a > 1)",
      createJavaError(
        "Value tlc2.overrides.FiniteSetsExt.quantify(tlc2.value.impl.Value,tlc2.value.impl.OpValue)",
        "Attempted to compute the number of elements in the overridden value Nat.",
      ),
    ],
    [
      'Quantify({1, 2}, LAMBDA a : IF a = 1 THEN TRUE ELSE "no")',
      "The second argument of Quantify should be a boolean-valued operator, but instead it is:\n<Operator LAMBDA>",
    ],
    ["Quantify({1, 2}, LAMBDA a : 1 \\div 0 = a)", "The second argument of \\div is 0."],
  ])("reports %s as the Java override does", async (expression, expected) => {
    expect(await printOverridden(FINITE_SETS, expression)).toBe(expected);
  });

  it.each([
    [
      "Quantify({x + 1, 2}, LAMBDA a : a > x) = 2",
      [
        "0 line 7, col 9 to line 7, col 50 of module M: 2:0",
        "1 line 7, col 9 to line 7, col 46 of module M: 1:0",
        "2 line 7, col 18 to line 7, col 27 of module M: 1:3",
        "3 line 7, col 19 to line 7, col 23 of module M: 1:0",
        "0 line 7, col 55 to line 7, col 60 of module M: 1:0",
      ],
    ],
    [
      "Quantify({q \\in {1, 2, 3} : q > x + 1}, LAMBDA a : a > x) = 2",
      [
        "0 line 7, col 9 to line 7, col 69 of module M: 2:0",
        "1 line 7, col 9 to line 7, col 65 of module M: 1:0",
        "2 line 7, col 18 to line 7, col 46 of module M: 1:3",
        "3 line 7, col 37 to line 7, col 45 of module M: 3:0",
        "3 line 7, col 25 to line 7, col 33 of module M: 1:4",
        "0 line 7, col 74 to line 7, col 79 of module M: 1:0",
      ],
    ],
    [
      "Quantify(1..(x + 2), LAMBDA a : a > x) = 2",
      [
        "0 line 7, col 9 to line 7, col 50 of module M: 2:0",
        "1 line 7, col 9 to line 7, col 46 of module M: 1:0",
        "0 line 7, col 55 to line 7, col 60 of module M: 1:0",
      ],
    ],
    [
      "Quantify({1, 2} \\cup {x}, LAMBDA a : a > x) = 2",
      [
        "0 line 7, col 9 to line 7, col 55 of module M: 2:0",
        "1 line 7, col 9 to line 7, col 51 of module M: 1:0",
        "2 line 7, col 18 to line 7, col 32 of module M: 1:0",
        "3 line 7, col 18 to line 7, col 23 of module M: 1:0",
        "3 line 7, col 30 to line 7, col 32 of module M: 1:2",
        "4 line 7, col 31 to line 7, col 31 of module M: 1:0",
        "0 line 7, col 60 to line 7, col 65 of module M: 1:0",
      ],
    ],
    [
      "Quantify(SUBSET {1, x}, LAMBDA a : x \\in a) = 2",
      [
        "0 line 7, col 9 to line 7, col 55 of module M: 2:0",
        "1 line 7, col 9 to line 7, col 51 of module M: 1:0",
        "2 line 7, col 18 to line 7, col 30 of module M: 1:9",
        "3 line 7, col 25 to line 7, col 30 of module M: 1:0",
        "0 line 7, col 60 to line 7, col 65 of module M: 1:0",
      ],
    ],
    [
      "Quantify({x, 1} \\X {2}, LAMBDA a : a[1] = x) = 1",
      [
        "0 line 7, col 9 to line 7, col 56 of module M: 2:0",
        "1 line 7, col 9 to line 7, col 52 of module M: 1:0",
        "2 line 7, col 18 to line 7, col 30 of module M: 1:9",
        "3 line 7, col 18 to line 7, col 23 of module M: 1:3",
        "4 line 7, col 19 to line 7, col 19 of module M: 1:0",
        "3 line 7, col 28 to line 7, col 30 of module M: 1:5",
        "0 line 7, col 61 to line 7, col 66 of module M: 1:0",
      ],
    ],
    [
      "Quantify({q + x : q \\in {1, 2}}, LAMBDA a : a = 1) = 1",
      [
        "0 line 7, col 9 to line 7, col 62 of module M: 2:0",
        "1 line 7, col 9 to line 7, col 58 of module M: 1:0",
        "2 line 7, col 18 to line 7, col 39 of module M: 1:3",
        "3 line 7, col 19 to line 7, col 23 of module M: 2:0",
        "3 line 7, col 33 to line 7, col 38 of module M: 1:3",
        "0 line 7, col 67 to line 7, col 72 of module M: 1:0",
      ],
    ],
    [
      "Quantify([{1} -> {x, 1}], LAMBDA a : a[1] = 1) = 1",
      [
        "0 line 7, col 9 to line 7, col 58 of module M: 2:0",
        "1 line 7, col 9 to line 7, col 54 of module M: 1:0",
        "2 line 7, col 18 to line 7, col 32 of module M: 1:7",
        "3 line 7, col 19 to line 7, col 21 of module M: 1:0",
        "3 line 7, col 26 to line 7, col 31 of module M: 1:3",
        "4 line 7, col 27 to line 7, col 27 of module M: 1:0",
        "0 line 7, col 63 to line 7, col 68 of module M: 1:0",
      ],
    ],
  ])("covers %s without the operator's definition", async (expression, expected) => {
    expect(await getNextCoverage(FINITE_SETS, expression)).toEqual(expected);
  });

  it("counts with an operator whose body is a literal, which TLC fails to cast to OpValue", async () => {
    expect(await printOverridden(FINITE_SETS, "Quantify({}, LAMBDA a : 3)")).toBe("0");
  });
});

describe("kSubset overridden in Java, as TLC does", () => {
  it.each<[string, number | undefined, string]>([
    ["S = S", undefined, "{} {0} {1} {0, 1} {} {0} {1} {0, 1} {} {0} {1} {0, 1}"],
    [
      "(CHOOSE w \\in S : TRUE) # {}",
      undefined,
      "{} {0} {1} {0, 1} {} {0} {1} {0, 1} {} {0} {1} {0, 1}",
    ],
    ["{<<w>> : w \\in S} # {}", 1, "{} {0} {1} {0, 1} {} {0} {1} {0, 1} {} {0} {1} {0, 1}"],
    [
      "S # {} /\\ {w \\in S : TRUE} # {}",
      undefined,
      "{} {0} {1} {0, 1} {} {0} {1} {0, 1} {} {0} {1} {0, 1}",
    ],
    ["S \\cup S # {}", undefined, "{} {0} {1} {0, 1} {} {0} {1} {0, 1} {} {0} {1} {0, 1}"],
    ["[{1} -> S] # {}", 1, "{} {0} {1} {0, 1} {} {0} {1} {0, 1} {} {0} {1} {0, 1}"],
    [
      "S \\in SUBSET S",
      1,
      "{} {0} {1} {0, 1} {} {0} {1} {0, 1} {} {0} {1} {0, 1} {} {0} {} {0} {1} {0, 1} {} {0} {1}",
    ],
    [
      "PrintT(S) /\\ S # {}",
      undefined,
      "{} {0} {1} {0, 1} {} {0} {1} {0, 1} {{0}, {1}} {} {0} {1} {0, 1}",
    ],
  ])(
    "checks the base S unites in %s with coverage %s as often as TLC",
    async (expression, coverage, prints) => {
      const result = await checkOverridden(
        "FiniteSetsExt, TLC, Integers, FiniteSets",
        `VARIABLE x\nInit == x = 0\nNext == x < 1 /\\ x' = x + 1 /\\ LET S == kSubset(1, UNION {q \\in SUBSET (x..1) : PrintT(q)}) IN ${expression}`,
        "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
        OVERRIDDEN_MODULES,
        coverage,
      );
      expect(result.prints.join(" ")).toBe(prints);
    },
  );

  it.each([
    ["kSubset(-1, 1..4)", "{}"],
    ["kSubset(2, 1..4)", "{{1, 2}, {1, 3}, {1, 4}, {2, 3}, {2, 4}, {3, 4}}"],
    ["kSubset(5, 1..4)", "{}"],
    ['kSubset(2, {"b", "a", "c"})', '{{"a", "b"}, {"a", "c"}, {"b", "c"}}'],
    ["kSubset(0, Nat)", "{{}}"],
    ["kSubset(-1, Nat)", "{}"],
    ["kSubset(0, {})", "{{}}"],
    ["kSubset(1, {})", "{}"],
    ["kSubset(1, 1..64)", "{s \\in SUBSET (1..64) : Cardinality(s) = 1}"],
    ["kSubset(2, 1..100)", "{s \\in SUBSET (1..100) : Cardinality(s) = 2}"],
    [
      "kSubset(50, 1..100)",
      createJavaError("Value tlc2.module.TLC.PrintT(tlc2.value.impl.Value)", "k=50 and n=100"),
    ],
    [
      "kSubset(1, Nat)",
      createJavaError(
        "Value tlc2.module.TLC.PrintT(tlc2.value.impl.Value)",
        "Attempted to compute the number of elements in the overridden value Nat.",
      ),
    ],
    [
      "kSubset(2, SUBSET {1, 2})",
      "{{{}, {1}}, {{}, {2}}, {{}, {1, 2}}, {{1}, {2}}, {{1}, {1, 2}}, {{2}, {1, 2}}}",
    ],
    ["kSubset(2, kSubset(1, 1..3))", "{{{1}, {2}}, {{1}, {3}}, {{2}, {3}}}"],
    [
      "kSubset(2, kSubset(2, 1..20))",
      "{s \\in SUBSET ({s \\in SUBSET (1..20) : Cardinality(s) = 2}) : Cardinality(s) = 2}",
    ],
    ["kSubset(1, {1, 2} \\cup {3})", "{{1}, {2}, {3}}"],
    ["kSubset(2, {q \\in 1..5 : q # 2})", "{{1, 3}, {1, 4}, {1, 5}, {3, 4}, {3, 5}, {4, 5}}"],
    [
      "kSubset(20, 1..40)",
      createJavaError("Value tlc2.module.TLC.PrintT(tlc2.value.impl.Value)", "k=20 and n=40"),
    ],
  ])("prints %s", async (expression, expected) => {
    expect(await printOverridden(FINITE_SETS, expression)).toBe(expected);
  });

  it.each([
    ["Cardinality(kSubset(2, 1..100))", "4950"],
    ["Cardinality(kSubset(15, 1..30))", "155117520"],
    ["Cardinality(kSubset(0, Nat))", "1"],
    ["Cardinality(kSubset(-1, Nat))", "0"],
    ["IsFiniteSet(kSubset(2, Nat))", "FALSE"],
    ["IsFiniteSet(kSubset(0, Nat))", "TRUE"],
    ["IsFiniteSet(kSubset(-3, Nat))", "TRUE"],
    [
      '<<{1, 2} \\in kSubset(2, Nat), {1, -2} \\in kSubset(2, Nat), {1} \\in kSubset(2, Nat), 1..50 \\in kSubset(50, 1..100), {} \\in kSubset(0, Nat), {} \\in kSubset(1, 1..3), {1} \\in kSubset(-1, 1..3), 1 \\in kSubset(4, 1..3), <<1>> \\in kSubset(2, 1..3), "a" \\notin kSubset(-1, 1..3)>>',
      "<<TRUE, FALSE, FALSE, TRUE, TRUE, FALSE, FALSE, FALSE, FALSE, TRUE>>",
    ],
    [
      "<<kSubset(2, 1..3) = {{1, 2}, {1, 3}, {2, 3}}, {{1, 2}, {1, 3}, {2, 3}} = kSubset(2, 1..3), kSubset(2, 1..3) = kSubset(1, 1..3), kSubset(4, 1..3) = {}, kSubset(4, 1..3) = kSubset(-1, Nat), kSubset(0, Nat) = kSubset(0, Int), kSubset(0, 1..3) = SUBSET {}, SUBSET {} = kSubset(0, 1..3), SUBSET (1..64) = kSubset(2, 1..64), kSubset(2, 1..64) = SUBSET (1..64), kSubset(20, 1..40) = kSubset(20, 1..40), kSubset(20, 1..40) = kSubset(20, 2..41), kSubset(20, 1..40) = kSubset(21, 1..40), kSubset(1, 1..3) # {{1}}, kSubset(2, Nat) = kSubset(2, Nat), kSubset(2, Nat) = kSubset(3, Nat)>>",
      "<< TRUE,\n   TRUE,\n   FALSE,\n   TRUE,\n   TRUE,\n   TRUE,\n   TRUE,\n   TRUE,\n   FALSE,\n   FALSE,\n   TRUE,\n   FALSE,\n   FALSE,\n   TRUE,\n   TRUE,\n   FALSE >>",
    ],
    [
      "<<kSubset(0, 1..3) \\subseteq SUBSET {}, kSubset(4, 1..3) \\subseteq SUBSET (1..2), kSubset(2, 1..3) \\subseteq SUBSET (1..2), kSubset(2, 1..3) \\subseteq kSubset(2, 1..100), SUBSET {} \\subseteq kSubset(0, Nat), {{1}} \\subseteq kSubset(1, Nat)>>",
      "<<TRUE, TRUE, FALSE, TRUE, TRUE, TRUE>>",
    ],
    ["Cardinality({kSubset(0, Nat), kSubset(1, Nat)})", "2"],
    ["Cardinality({SUBSET (1..64), kSubset(2, 1..64)})", "2"],
    ["TLCFP(kSubset(2, 1..20))", "1519157562"],
    ["TLCFP({kSubset(2, 1..8), kSubset(1, 1..5)})", "-1594226081"],
    ["{s \\in SUBSET (1..12) : Cardinality(s) = 2} = kSubset(2, 1..12)", "TRUE"],
    [
      'SUBSET {1, "a"} = kSubset(1, Nat)',
      "Attempted to compute the number of elements in the overridden value Nat.",
    ],
  ])("counts, tests and compares %s with and without coverage", async (expression, expected) => {
    expect(await printOverridden(FINITE_SETS, expression)).toBe(expected);
    expect(await printWithoutCoverage(FINITE_SETS, expression)).toBe(expected);
  });

  it.each([
    [
      "{kSubset(3, 1..6), kSubset(1, 1..20)}",
      "{ { {1},\n    {2},\n    {3},\n    {4},\n    {5},\n    {6},\n    {7},\n    {8},\n    {9},\n    {10},\n    {11},\n    {12},\n    {13},\n    {14},\n    {15},\n    {16},\n    {17},\n    {18},\n    {19},\n    {20} },\n  { {1, 2, 3},\n    {1, 2, 4},\n    {1, 2, 5},\n    {1, 2, 6},\n    {1, 3, 4},\n    {1, 3, 5},\n    {1, 3, 6},\n    {1, 4, 5},\n    {1, 4, 6},\n    {1, 5, 6},\n    {2, 3, 4},\n    {2, 3, 5},\n    {2, 3, 6},\n    {2, 4, 5},\n    {2, 4, 6},\n    {2, 5, 6},\n    {3, 4, 5},\n    {3, 4, 6},\n    {3, 5, 6},\n    {4, 5, 6} } }",
    ],
    [
      "{kSubset(1, 1..20), kSubset(3, 1..6)}",
      "{ { {1},\n    {2},\n    {3},\n    {4},\n    {5},\n    {6},\n    {7},\n    {8},\n    {9},\n    {10},\n    {11},\n    {12},\n    {13},\n    {14},\n    {15},\n    {16},\n    {17},\n    {18},\n    {19},\n    {20} },\n  { {1, 2, 3},\n    {1, 2, 4},\n    {1, 2, 5},\n    {1, 2, 6},\n    {1, 3, 4},\n    {1, 3, 5},\n    {1, 3, 6},\n    {1, 4, 5},\n    {1, 4, 6},\n    {1, 5, 6},\n    {2, 3, 4},\n    {2, 3, 5},\n    {2, 3, 6},\n    {2, 4, 5},\n    {2, 4, 6},\n    {2, 5, 6},\n    {3, 4, 5},\n    {3, 4, 6},\n    {3, 5, 6},\n    {4, 5, 6} } }",
    ],
    [
      "{kSubset(1, 1..5), kSubset(2, 1..8), kSubset(-1, 1..3), kSubset(0, 1..2)}",
      "{ {},\n  {{}},\n  {{1}, {2}, {3}, {4}, {5}},\n  { {1, 2},\n    {1, 3},\n    {1, 4},\n    {1, 5},\n    {1, 6},\n    {1, 7},\n    {1, 8},\n    {2, 3},\n    {2, 4},\n    {2, 5},\n    {2, 6},\n    {2, 7},\n    {2, 8},\n    {3, 4},\n    {3, 5},\n    {3, 6},\n    {3, 7},\n    {3, 8},\n    {4, 5},\n    {4, 6},\n    {4, 7},\n    {4, 8},\n    {5, 6},\n    {5, 7},\n    {5, 8},\n    {6, 7},\n    {6, 8},\n    {7, 8} } }",
    ],
    ["{kSubset(2, 1..3), {{1}}, SUBSET {1}}", "{{{1}}, {{}, {1}}, {{1, 2}, {1, 3}, {2, 3}}}"],
    ["{kSubset(1, 1..3), kSubset(2, 1..3)}", "{{{1}, {2}, {3}}, {{1, 2}, {1, 3}, {2, 3}}}"],
    [
      "{kSubset(2, 2..4), kSubset(2, 1..3)}",
      "{{{1, 2}, {1, 3}, {2, 3}}, {{2, 3}, {2, 4}, {3, 4}}}",
    ],
    [
      "{SUBSET {1, 2}, kSubset(3, 1..4), kSubset(1, 1..4)}",
      "{ {{}, {1}, {2}, {1, 2}},\n  {{1}, {2}, {3}, {4}},\n  {{1, 2, 3}, {1, 2, 4}, {1, 3, 4}, {2, 3, 4}} }",
    ],
    ["UNION kSubset(2, 1..4)", "{1, 2, 3, 4}"],
    ["UNION {kSubset(2, 1..3), kSubset(1, 1..3)}", "{{1}, {2}, {3}, {1, 2}, {1, 3}, {2, 3}}"],
    ["kSubset(2, 1..3) \\cup kSubset(1, 1..3)", "{{1}, {2}, {3}, {1, 2}, {1, 3}, {2, 3}}"],
    ["kSubset(2, 1..3) \\ {{1, 2}}", "{{1, 3}, {2, 3}}"],
    ["kSubset(2, 1..3) \\cap SUBSET {1, 2}", "{{1, 2}}"],
    ["kSubset(1, 1..2) \\X {1}", "{<<{1}, 1>>, <<{2}, 1>>}"],
    ["[kSubset(1, 1..2) -> {1}]", "{({1} :> 1 @@ {2} :> 1)}"],
    ["[a : kSubset(1, 1..2)]", "{[a |-> {1}], [a |-> {2}]}"],
    ["SUBSET kSubset(1, 1..2)", "{{}, {{1}}, {{2}}, {{1}, {2}}}"],
    ["SUBSET kSubset(2, 1..20)", "SUBSET {s \\in SUBSET (1..20) : Cardinality(s) = 2}"],
    [
      "[a |-> kSubset(2, 1..20), b |-> kSubset(2, 1..3)]",
      "[a |-> {s \\in SUBSET (1..20) : Cardinality(s) = 2}, b |-> {{1, 2}, {1, 3}, {2, 3}}]",
    ],
    ["{s \\in kSubset(2, 1..4) : 1 \\in s}", "{{1, 2}, {1, 3}, {1, 4}}"],
    ["CHOOSE s \\in kSubset(2, 1..100) : 5 \\in s", "{1, 5}"],
    ["\\E s \\in kSubset(20, 1..40) : 21 \\in s", "Subset too large."],
    ["DOMAIN [s \\in kSubset(1, 1..2) |-> Cardinality(s)]", "{{1}, {2}}"],
    ["ToString(kSubset(2, 1..3))", '"{{1, 2}, {1, 3}, {2, 3}}"'],
    ["ToString(kSubset(2, 1..20))", '"{s \\\\in SUBSET (1..20) : Cardinality(s) = 2}"'],
    [
      "ToString(kSubset(1, {(LET Pair(q, p) == [p |-> p, q |-> q] IN Pair(2, 1))} \\X {1, 2}))",
      '"{{<<[p |-> 1, q |-> 2], 1>>}, {<<[p |-> 1, q |-> 2], 2>>}}"',
    ],
    [
      "kSubset(2, {<<1>>, <<2, 1>>, <<0, 5>>})",
      "{{<<1>>, <<0, 5>>}, {<<1>>, <<2, 1>>}, {<<0, 5>>, <<2, 1>>}}",
    ],
    ["<<kSubset(2, 1..20) \\cup {}>>", "<<{s \\in SUBSET (1..20) : Cardinality(s) = 2}>>"],
  ])("orders and combines %s", async (expression, expected) => {
    expect(await printOverridden(FINITE_SETS, expression)).toBe(expected);
  });

  it.each([
    [
      'kSubset("a", 1..3)',
      'The first argument of kSubset should be a natural number, but instead it is:\n"a"',
    ],
    ["kSubset(2, 3)", "The second argument of kSubset should be a set, but instead it is:\n3"],
    [
      "kSubset(2, <<1, 2>>)",
      "The second argument of kSubset should be a set, but instead it is:\n<<1, 2>>",
    ],
    ["kSubset(0, 3)", "The second argument of kSubset should be a set, but instead it is:\n3"],
    [
      "Cardinality(kSubset(2, Nat))",
      createJavaError(
        "IntValue tlc2.module.FiniteSets.Cardinality(tlc2.value.impl.Value)",
        "Attempted to compute the number of elements in the overridden value Nat.",
      ),
    ],
    [
      "Cardinality(kSubset(20, 1..40))",
      createJavaError(
        "IntValue tlc2.module.FiniteSets.Cardinality(tlc2.value.impl.Value)",
        "k=20 and n=40",
      ),
    ],
    [
      "UNION kSubset(20, 1..40)",
      createJavaError("Value tlc2.module.TLC.PrintT(tlc2.value.impl.Value)", "Subset too large."),
    ],
    [
      "UNION kSubset(1, Nat)",
      createJavaError(
        "Value tlc2.module.TLC.PrintT(tlc2.value.impl.Value)",
        "Attempted to compute the number of elements in the overridden value Nat.",
      ),
    ],
    [
      "\\A s \\in kSubset(1, Nat) : TRUE",
      "Attempted to compute the number of elements in the overridden value Nat.",
    ],
    ["1 \\in kSubset(2, 1..3)", "Attempted to compute the number of elements in the integer 1."],
    [
      "<<1>> \\in kSubset(1, 1..3)",
      "Attempted to check if the non-enumerable value\n<<1>>\nis element of\n{{1}, {2}, {3}}",
    ],
    [
      "Nat \\in kSubset(1, 1..3)",
      "Attempted to compute the number of elements in the overridden value Nat.",
    ],
    [
      '{"a"} \\in kSubset(1, 1..3)',
      'Attempted to check if the value:\n"a"\nis in the integer interval 1..3',
    ],
    [
      "kSubset(2, 1..3) = 1",
      "Attempted to check equality of the set {{1, 2}, {1, 3}, {2, 3}} with the value:\n1",
    ],
    [
      "1 = kSubset(2, 1..3)",
      "Attempted to check equality of integer 1 with non-integer:\n{{1, 2}, {1, 3}, {2, 3}}",
    ],
    [
      "kSubset(2, Nat) = {{1, 2}}",
      "Attempted to compute the number of elements in the overridden value Nat.",
    ],
    [
      "kSubset(2, Nat) = kSubset(2, 1..3)",
      "Attempted to compare overridden value Nat with non-overridden value:\n1..3",
    ],
    [
      "kSubset(2, 1..3)[1]",
      "A non-function (a set of the form SUBSET S) was applied as a function.\nline 5, col 15 to line 5, col 33 of module M",
    ],
    [
      "DOMAIN kSubset(2, 1..3)",
      "Attempted to apply the operator DOMAIN to a non-function\n(a set of the form SUBSET S)\nline 5, col 15 to line 5, col 37 of module M",
    ],
    [
      "[kSubset(2, 1..3) EXCEPT ![1] = 2]",
      "Attempted to apply EXCEPT construct to the value {{1, 2}, {1, 3}, {2, 3}}.",
    ],
    [
      'kSubset(1, {1, "a"})',
      createJavaError(
        "Value tlc2.module.TLC.PrintT(tlc2.value.impl.Value)",
        'Attempted to compare string "a" with non-string:\n1',
      ),
    ],
    [
      "kSubset(2, {q \\in Nat : q < 4})",
      createJavaError(
        "Value tlc2.module.TLC.PrintT(tlc2.value.impl.Value)",
        "Attempted to enumerate { x \\in S : p(x) } when S:\nNat\nis not enumerable",
      ),
    ],
    [
      "kSubset(1, Nat) \\cup {{1}}",
      createJavaError(
        "Value tlc2.module.TLC.PrintT(tlc2.value.impl.Value)",
        "Attempted to compute the number of elements in the overridden value Nat.",
      ),
    ],
    [
      "{kSubset(1, Nat), kSubset(2, Int)}",
      createJavaError(
        "Value tlc2.module.TLC.PrintT(tlc2.value.impl.Value)",
        "Attempted to compute the number of elements in the overridden value Int.",
      ),
    ],
    [
      "kSubset(2, SUBSET Nat)",
      createJavaError(
        "Value tlc2.module.TLC.PrintT(tlc2.value.impl.Value)",
        "Attempted to compute the number of elements in the overridden value Nat.",
      ),
    ],
    [
      "kSubset(1, 1..3) + 1",
      createJavaError(
        "IntValue tlc2.module.Integers.Plus(tlc2.value.impl.IntValue,tlc2.value.impl.IntValue)",
        "Cannot cast tlc2.value.impl.KSubsetValue to tlc2.value.impl.IntValue",
      ),
    ],
    [
      "IF kSubset(1, 1..3) THEN 1 ELSE 2",
      "A non-boolean expression (a set of the form SUBSET S) was used as the condition of an IF.\nline 5, col 15 to line 5, col 47 of module M",
    ],
  ])("reports %s as KSubsetValue does", async (expression, expected) => {
    expect(await printOverridden(FINITE_SETS, expression)).toBe(expected);
  });

  it.each([
    [
      "([a : {x}] \\ {}) \\notin kSubset(2, [a : {x, 1}])",
      [
        "0 line 7, col 9 to line 7, col 56 of module M: 2:0",
        "1 line 7, col 10 to line 7, col 23 of module M: 1:0",
        "2 line 7, col 10 to line 7, col 18 of module M: 1:1",
        "3 line 7, col 15 to line 7, col 17 of module M: 1:2",
        "4 line 7, col 16 to line 7, col 16 of module M: 1:0",
        "2 line 7, col 22 to line 7, col 23 of module M: 1:0",
        "1 line 7, col 33 to line 7, col 56 of module M: 1:0",
        "0 line 7, col 61 to line 7, col 66 of module M: 1:0",
      ],
    ],
    [
      "kSubset(1, {x, 1}) = {{0}, {1}}",
      [
        "0 line 7, col 9 to line 7, col 39 of module M: 2:0",
        "1 line 7, col 9 to line 7, col 26 of module M: 1:0",
        "2 line 7, col 20 to line 7, col 25 of module M: 1:2",
        "3 line 7, col 21 to line 7, col 21 of module M: 1:0",
        "1 line 7, col 30 to line 7, col 39 of module M: 1:0",
        "0 line 7, col 44 to line 7, col 49 of module M: 1:0",
      ],
    ],
    [
      "\\A s \\in kSubset(1, {x, 1}) : s # {}",
      [
        "0 line 7, col 39 to line 7, col 54 of module M: 1:0",
        "1 line 7, col 39 to line 7, col 44 of module M: 3:0",
        "2 line 7, col 39 to line 7, col 39 of module M: 2:0",
        "2 line 7, col 43 to line 7, col 44 of module M: 2:0",
        "1 line 7, col 49 to line 7, col 54 of module M: 2:0",
        "2 line 7, col 49 to line 7, col 50 of module M: 1:0",
        "2 line 7, col 54 to line 7, col 54 of module M: 2:0",
        "0 line 7, col 18 to line 7, col 35 of module M: 1:0",
      ],
    ],
    [
      "\\E s \\in kSubset(1, {x, 1}) : s = {1}",
      [
        "0 line 7, col 39 to line 7, col 45 of module M: 3:0",
        "1 line 7, col 39 to line 7, col 39 of module M: 2:0",
        "1 line 7, col 43 to line 7, col 45 of module M: 2:0",
        "0 line 7, col 50 to line 7, col 55 of module M: 1:0",
        "0 line 7, col 18 to line 7, col 35 of module M: 1:0",
      ],
    ],
    [
      "{1} \\in kSubset(1, {x, 1})",
      [
        "0 line 7, col 9 to line 7, col 34 of module M: 2:0",
        "1 line 7, col 9 to line 7, col 11 of module M: 1:2",
        "1 line 7, col 17 to line 7, col 34 of module M: 1:0",
        "0 line 7, col 39 to line 7, col 44 of module M: 1:0",
      ],
    ],
    [
      "kSubset(2, 1..(x + 3)) # {}",
      [
        "0 line 7, col 9 to line 7, col 35 of module M: 2:0",
        "1 line 7, col 9 to line 7, col 30 of module M: 1:0",
        "1 line 7, col 34 to line 7, col 35 of module M: 1:0",
        "0 line 7, col 40 to line 7, col 45 of module M: 1:0",
      ],
    ],
    [
      "Cardinality(kSubset(2, {x, 1, 2})) = 3",
      [
        "0 line 7, col 9 to line 7, col 46 of module M: 2:0",
        "1 line 7, col 9 to line 7, col 42 of module M: 1:0",
        "0 line 7, col 51 to line 7, col 56 of module M: 1:0",
      ],
    ],
    [
      "{s \\in kSubset(1, {x, 1}) : x \\in s} # {}",
      [
        "0 line 7, col 9 to line 7, col 49 of module M: 2:0",
        "1 line 7, col 9 to line 7, col 44 of module M: 1:3",
        "2 line 7, col 37 to line 7, col 43 of module M: 2:0",
        "2 line 7, col 16 to line 7, col 33 of module M: 1:0",
        "1 line 7, col 48 to line 7, col 49 of module M: 1:0",
        "0 line 7, col 54 to line 7, col 59 of module M: 1:0",
      ],
    ],
    [
      "{Cardinality(s) : s \\in kSubset(1, {x, 1})} = {1}",
      [
        "0 line 7, col 9 to line 7, col 57 of module M: 2:0",
        "1 line 7, col 9 to line 7, col 51 of module M: 1:0",
        "2 line 7, col 10 to line 7, col 23 of module M: 2:0",
        "2 line 7, col 33 to line 7, col 50 of module M: 1:0",
        "1 line 7, col 55 to line 7, col 57 of module M: 1:0",
        "0 line 7, col 62 to line 7, col 67 of module M: 1:0",
      ],
    ],
    [
      "kSubset(1, {x, 1}) \\cup {{x}} # {}",
      [
        "0 line 7, col 9 to line 7, col 42 of module M: 2:0",
        "1 line 7, col 9 to line 7, col 37 of module M: 1:0",
        "2 line 7, col 9 to line 7, col 26 of module M: 1:0",
        "2 line 7, col 33 to line 7, col 37 of module M: 1:11",
        "3 line 7, col 34 to line 7, col 36 of module M: 1:0",
        "1 line 7, col 41 to line 7, col 42 of module M: 1:0",
        "0 line 7, col 47 to line 7, col 52 of module M: 1:0",
      ],
    ],
    [
      "kSubset(1, {q \\in {1, 2, 3} : q > x}) # {}",
      [
        "0 line 7, col 9 to line 7, col 50 of module M: 2:0",
        "1 line 7, col 9 to line 7, col 45 of module M: 1:0",
        "2 line 7, col 20 to line 7, col 44 of module M: 1:3",
        "3 line 7, col 39 to line 7, col 43 of module M: 3:0",
        "3 line 7, col 27 to line 7, col 35 of module M: 1:4",
        "1 line 7, col 49 to line 7, col 50 of module M: 1:0",
        "0 line 7, col 55 to line 7, col 60 of module M: 1:0",
      ],
    ],
    [
      "kSubset(1, SUBSET {x, 1}) # {}",
      [
        "0 line 7, col 9 to line 7, col 38 of module M: 2:0",
        "1 line 7, col 9 to line 7, col 33 of module M: 1:0",
        "2 line 7, col 20 to line 7, col 32 of module M: 1:8",
        "3 line 7, col 27 to line 7, col 32 of module M: 1:0",
        "1 line 7, col 37 to line 7, col 38 of module M: 1:0",
        "0 line 7, col 43 to line 7, col 48 of module M: 1:0",
      ],
    ],
    [
      "\\A s \\in kSubset(1, SUBSET {x, 1}) : s # {}",
      [
        "0 line 7, col 46 to line 7, col 61 of module M: 3:0",
        "1 line 7, col 46 to line 7, col 51 of module M: 5:0",
        "2 line 7, col 46 to line 7, col 46 of module M: 4:0",
        "2 line 7, col 50 to line 7, col 51 of module M: 4:0",
        "1 line 7, col 56 to line 7, col 61 of module M: 4:0",
        "2 line 7, col 56 to line 7, col 57 of module M: 3:0",
        "2 line 7, col 61 to line 7, col 61 of module M: 4:0",
        "0 line 7, col 18 to line 7, col 42 of module M: 1:0",
        "1 line 7, col 29 to line 7, col 41 of module M: 1:4",
        "2 line 7, col 36 to line 7, col 41 of module M: 1:0",
      ],
    ],
    [
      "UNION kSubset(1, {x, 1}) = {0, 1}",
      [
        "0 line 7, col 9 to line 7, col 41 of module M: 2:0",
        "1 line 7, col 9 to line 7, col 32 of module M: 1:0",
        "2 line 7, col 15 to line 7, col 32 of module M: 1:0",
        "3 line 7, col 26 to line 7, col 31 of module M: 1:9",
        "4 line 7, col 27 to line 7, col 27 of module M: 1:0",
        "1 line 7, col 36 to line 7, col 41 of module M: 1:0",
        "0 line 7, col 46 to line 7, col 51 of module M: 1:0",
      ],
    ],
    [
      "(kSubset(1, {x, 1}) \\subseteq kSubset(1, {x, 1}))",
      [
        "0 line 7, col 10 to line 7, col 56 of module M: 2:0",
        "1 line 7, col 10 to line 7, col 27 of module M: 1:0",
        "2 line 7, col 21 to line 7, col 26 of module M: 1:4",
        "3 line 7, col 22 to line 7, col 22 of module M: 1:0",
        "1 line 7, col 39 to line 7, col 56 of module M: 1:0",
        "0 line 7, col 62 to line 7, col 67 of module M: 1:0",
      ],
    ],
    [
      "kSubset(1, {x, 1} \\cup {2}) # {}",
      [
        "0 line 7, col 9 to line 7, col 40 of module M: 2:0",
        "1 line 7, col 9 to line 7, col 35 of module M: 1:0",
        "2 line 7, col 20 to line 7, col 34 of module M: 1:0",
        "3 line 7, col 20 to line 7, col 25 of module M: 1:0",
        "3 line 7, col 32 to line 7, col 34 of module M: 1:2",
        "1 line 7, col 39 to line 7, col 40 of module M: 1:0",
        "0 line 7, col 45 to line 7, col 50 of module M: 1:0",
      ],
    ],
    [
      "(CHOOSE s \\in kSubset(1, SUBSET {x, 1}) : TRUE) # {x}",
      [
        "0 line 7, col 9 to line 7, col 61 of module M: 2:0",
        "1 line 7, col 10 to line 7, col 54 of module M: 2:0",
        "2 line 7, col 51 to line 7, col 54 of module M: 2:0",
        "2 line 7, col 23 to line 7, col 47 of module M: 2:0",
        "3 line 7, col 34 to line 7, col 46 of module M: 2:8",
        "4 line 7, col 41 to line 7, col 46 of module M: 2:0",
        "1 line 7, col 59 to line 7, col 61 of module M: 2:0",
        "0 line 7, col 66 to line 7, col 71 of module M: 0:0",
      ],
    ],
    [
      "{{x}} \\in kSubset(1, SUBSET {x, 1})",
      [
        "0 line 7, col 9 to line 7, col 43 of module M: 2:0",
        "1 line 7, col 9 to line 7, col 13 of module M: 1:2",
        "2 line 7, col 10 to line 7, col 12 of module M: 1:2",
        "3 line 7, col 11 to line 7, col 11 of module M: 1:0",
        "1 line 7, col 19 to line 7, col 43 of module M: 1:0",
        "0 line 7, col 48 to line 7, col 53 of module M: 1:0",
      ],
    ],
    [
      "Cardinality(kSubset(1, SUBSET {x, 1})) = 4",
      [
        "0 line 7, col 9 to line 7, col 50 of module M: 2:0",
        "1 line 7, col 9 to line 7, col 46 of module M: 1:0",
        "0 line 7, col 55 to line 7, col 60 of module M: 1:0",
      ],
    ],
    [
      "Cardinality(kSubset(1, {x, 1} \\X {x, 1})) = 4",
      [
        "0 line 7, col 9 to line 7, col 53 of module M: 2:0",
        "1 line 7, col 9 to line 7, col 49 of module M: 1:0",
        "0 line 7, col 58 to line 7, col 63 of module M: 1:0",
      ],
    ],
    [
      "\\A s \\in kSubset(1, {x, 1} \\X {x, 1}) : s # {}",
      [
        "0 line 7, col 49 to line 7, col 64 of module M: 3:0",
        "1 line 7, col 49 to line 7, col 54 of module M: 5:0",
        "2 line 7, col 49 to line 7, col 49 of module M: 4:0",
        "2 line 7, col 53 to line 7, col 54 of module M: 4:0",
        "1 line 7, col 59 to line 7, col 64 of module M: 4:0",
        "2 line 7, col 59 to line 7, col 60 of module M: 3:0",
        "2 line 7, col 64 to line 7, col 64 of module M: 4:0",
        "0 line 7, col 18 to line 7, col 45 of module M: 1:0",
        "1 line 7, col 29 to line 7, col 44 of module M: 1:12",
        "2 line 7, col 29 to line 7, col 34 of module M: 1:3",
        "3 line 7, col 30 to line 7, col 30 of module M: 1:0",
        "2 line 7, col 39 to line 7, col 44 of module M: 1:7",
        "3 line 7, col 40 to line 7, col 40 of module M: 1:0",
      ],
    ],
    [
      "kSubset(1, SUBSET {x, 1}) = kSubset(1, SUBSET {x, 1})",
      [
        "0 line 7, col 9 to line 7, col 61 of module M: 2:0",
        "1 line 7, col 9 to line 7, col 33 of module M: 1:0",
        "1 line 7, col 37 to line 7, col 61 of module M: 1:0",
        "0 line 7, col 66 to line 7, col 71 of module M: 1:0",
      ],
    ],
    [
      "\\A s \\in kSubset(0, SUBSET {x, 1}) : s = {}",
      [
        "0 line 7, col 46 to line 7, col 51 of module M: 2:0",
        "1 line 7, col 46 to line 7, col 46 of module M: 1:0",
        "1 line 7, col 50 to line 7, col 51 of module M: 1:0",
        "0 line 7, col 56 to line 7, col 61 of module M: 1:0",
        "0 line 7, col 18 to line 7, col 42 of module M: 1:0",
      ],
    ],
    [
      "\\A s \\in kSubset(9, SUBSET {x, 1}) : s = {}",
      [
        "0 line 7, col 9 to line 7, col 61 of module M: 1:0",
        "1 line 7, col 56 to line 7, col 61 of module M: 0:0",
        "1 line 7, col 18 to line 7, col 42 of module M: 2:0",
      ],
    ],
    [
      "{kSubset(1, SUBSET {x, 1}), SUBSET {x, 1}, {{1}}} # {}",
      [
        "0 line 7, col 9 to line 7, col 62 of module M: 2:0",
        "1 line 7, col 9 to line 7, col 57 of module M: 1:0",
        "2 line 7, col 10 to line 7, col 34 of module M: 1:0",
        "3 line 7, col 21 to line 7, col 33 of module M: 1:8",
        "4 line 7, col 28 to line 7, col 33 of module M: 1:0",
        "2 line 7, col 37 to line 7, col 49 of module M: 1:8",
        "3 line 7, col 44 to line 7, col 49 of module M: 1:0",
        "2 line 7, col 52 to line 7, col 56 of module M: 1:0",
        "1 line 7, col 61 to line 7, col 62 of module M: 1:0",
        "0 line 7, col 67 to line 7, col 72 of module M: 1:0",
      ],
    ],
  ])("covers %s", async (expression, expected) => {
    expect(await getNextCoverage(FINITE_SETS, expression)).toEqual(expected);
  });
});

describe("FoldBag overridden in Java, as TLC does", () => {
  it.each([
    [
      "FoldBag(LAMBDA a, b : <<a, b>>, 0, (3 :> 1) @@ (1 :> 2) @@ (2 :> 1))",
      "<<<<<<<<0, 3>>, 1>>, 1>>, 2>>",
    ],
    [
      'FoldBag(LAMBDA a, b : <<a, b>>, 0, [q \\in {"b", "a"} |-> 2])',
      '<<<<<<<<0, "a">>, "a">>, "b">>, "b">>',
    ],
    ["FoldBag(LAMBDA a, b : <<a, b>>, 0, <<1, 2>>)", "<<<<<<0, 1>>, 2>>, 2>>"],
    ["FoldBag(LAMBDA a, b : <<a, b>>, 0, [a |-> 1, b |-> 2])", '<<<<<<0, "a">>, "b">>, "b">>'],
    ["FoldBag(LAMBDA a, b : <<a, b>>, 0, <<>>)", "0"],
    ["FoldBag(LAMBDA a, b : <<a, b>>, 0, SetToBag({2, 1}))", "<<<<0, 1>>, 2>>"],
    ["SumBag((1 :> 2) @@ (2 :> 1) @@ (3 :> 3))", "13"],
    ["ProductBag((1 :> 2) @@ (2 :> 1) @@ (3 :> 3))", "54"],
    ["FoldBag(+, 0, (1 :> 2) @@ (2 :> 1))", "4"],
    ["FoldBag(-, 0, (1 :> 2) @@ (2 :> 1))", "-4"],
    ["FoldBag(LAMBDA a, b : <<a, b>>, 0, BagAdd((3 :> 1), 1))", "<<<<0, 1>>, 3>>"],
    ["FoldBag(LAMBDA a, b : <<a, b>>, 0, [q \\in {3, 1} |-> q])", "<<<<<<<<0, 1>>, 3>>, 3>>, 3>>"],
    [
      "FoldBag(LAMBDA a, b : <<a, b>>, 0, [[b |-> 1, a |-> 1] EXCEPT !.a = 2])",
      '<<<<<<0, "a">>, "a">>, "b">>',
    ],
    ["FoldBag(LAMBDA a, b : <<a, b>>, 0, 1 :> 1)", "<<0, 1>>"],
  ])("folds %s in the order of the bag's elements", async (expression, expected) => {
    expect(await printOverridden(BAGS, expression)).toBe(expected);
  });

  it.each([
    ["FoldBag(+, 0, 3)", "The third argument of FoldBag should be a bag, but instead it is:\n3"],
    [
      "FoldBag(+, 0, 1 :> 0)",
      "Applying FoldBag to the following value,\nwhich is not an element of Nat:\n0 (in: 1:>0)",
    ],
    [
      "FoldBag(+, 0, (1 :> 1) @@ (2 :> -1))",
      "Applying FoldBag to the following value,\nwhich is not an element of Nat:\n-1 (in: 2:>-1)",
    ],
    [
      'FoldBag(+, 0, "a" :> 1)',
      createJavaError(
        "Value tlc2.overrides.BagsExt.foldBag(tlc2.value.impl.OpValue,tlc2.value.impl.Value,tlc2.value.impl.Value)",
        createJavaError(
          "IntValue tlc2.module.Integers.Plus(tlc2.value.impl.IntValue,tlc2.value.impl.IntValue)",
          "Cannot cast tlc2.value.impl.StringValue to tlc2.value.impl.IntValue",
        ),
      ),
    ],
    [
      "FoldBag(+, 0, [q \\in Nat |-> 1])",
      createJavaError(
        "Value tlc2.overrides.BagsExt.foldBag(tlc2.value.impl.OpValue,tlc2.value.impl.Value,tlc2.value.impl.Value)",
        "Attempted to compute the number of elements in the overridden value Nat.",
      ),
    ],
    [
      'FoldBag(+, 0, "x" :> <<1>>)',
      'Applying FoldBag to the following value,\nwhich is not an element of Nat:\n<<1>> (in: "x":><<1>>)',
    ],
    [
      "FoldBag(LAMBDA a, b : PrintT(<<a, b>>), 0, (1 :> 2) @@ (2 :> 0))",
      "<<0, 1>>\n<<TRUE, 1>>\nApplying FoldBag to the following value,\nwhich is not an element of Nat:\n0 (in: 2:>0)",
    ],
    ["FoldBag(LAMBDA a, b : 1 \\div 0, 0, 1 :> 1)", "The second argument of \\div is 0."],
  ])("reports %s as the Java override does", async (expression, expected) => {
    expect(await printOverridden(BAGS, expression)).toBe(expected);
  });

  it.each([
    [
      "FoldBag(LAMBDA a, b : a + b, x, (1 :> 2) @@ (2 :> 1)) = 4",
      [
        "0 line 7, col 9 to line 7, col 65 of module M: 2:0",
        "1 line 7, col 9 to line 7, col 61 of module M: 1:0",
        "0 line 7, col 70 to line 7, col 75 of module M: 1:0",
      ],
    ],
    [
      "FoldBag(+, x, [q \\in {1, 2} |-> q + x]) = 5",
      [
        "0 line 7, col 9 to line 7, col 51 of module M: 2:0",
        "1 line 7, col 9 to line 7, col 47 of module M: 1:0",
        "2 line 7, col 20 to line 7, col 20 of module M: 1:0",
        "2 line 7, col 23 to line 7, col 46 of module M: 1:2",
        "3 line 7, col 41 to line 7, col 45 of module M: 2:0",
        "3 line 7, col 30 to line 7, col 35 of module M: 1:3",
        "0 line 7, col 56 to line 7, col 61 of module M: 1:0",
      ],
    ],
    [
      "SumBag(<<1, 2>>) = 5 + x",
      [
        "0 line 7, col 9 to line 7, col 32 of module M: 2:0",
        "1 line 7, col 9 to line 7, col 24 of module M: 1:0",
        "2 line 127, col 4 to line 127, col 34 of module BagsExt: 1:0",
        "2 line 7, col 16 to line 7, col 23 of module M: 1:2",
        "1 line 7, col 28 to line 7, col 32 of module M: 1:0",
        "0 line 7, col 37 to line 7, col 42 of module M: 1:0",
      ],
    ],
  ])("covers %s without the operator's definition", async (expression, expected) => {
    expect(await getNextCoverage(BAGS, expression)).toEqual(expected);
  });
});

describe("choose overridden in Java, as TLC does", () => {
  it.each([
    ["factorial[0]", "1"],
    ["factorial[1]", "1"],
    ["factorial[5]", "120"],
    ["factorial[12]", "479001600"],
    ["choose(0, 0)", "1"],
    ["choose(5, 0)", "1"],
    ["choose(5, 2)", "10"],
    ["choose(5, 5)", "1"],
    ["choose(3, 5)", "0"],
    ["choose(30, 15)", "155117520"],
    ["choose(33, 16)", "1166803110"],
    ["choose(62, 2)", "1891"],
    ["choose(63, 3)", "39711"],
    ["choose(70, 2)", "2415"],
    ["choose(100, 3)", "161700"],
    ["choose(65, 64)", "65"],
    ["choose(70, 68)", "2415"],
    ["factorial[3] + 1", "7"],
    ["[q \\in 0..3 |-> factorial[q]]", "(0 :> 1 @@ 1 :> 1 @@ 2 :> 2 @@ 3 :> 6)"],
    ["DOMAIN factorial", "Nat"],
  ])("computes %s", async (expression, expected) => {
    expect(await printOverridden(COMBINATORICS, expression)).toBe(expected);
  });

  it.each([
    ["factorial[13]", "Overflow when computing 13*479001600"],
    [
      "factorial[-1]",
      "In applying the function\n[n \\in Nat |-> <expression line 5, col 5 to line 5, col 43 of module Combinatorics>],\nthe first argument is:\n-1\nwhich is not in its domain.\n",
    ],
    ['factorial["a"]', 'Attempted to check if the value:\n"a"\nis an element of Nat.'],
    ["choose(34, 17)", "Overflow when computing 34choose17"],
    ["choose(100, 50)", "Overflow when computing 100choose50"],
    ["choose(70, 30)", "Overflow when computing 70choose30"],
    [
      "choose(-1, 2)",
      "The first argument of choose should be a natural number, but instead it is:\n-1",
    ],
    [
      "choose(2, -1)",
      "The second argument of choose should be a natural number, but instead it is:\n-1",
    ],
    [
      'choose("a", 1)',
      'The first argument of choose should be a natural number, but instead it is:\n"a"',
    ],
    ["choose(200, 60)", "Overflow when computing 200choose60"],
  ])("reports %s as TLC does", async (expression, expected) => {
    expect(await printOverridden(COMBINATORICS, expression)).toBe(expected);
  });

  it.each([
    [
      "choose(x + 4, 2) = 6",
      [
        "0 line 7, col 9 to line 7, col 28 of module M: 2:0",
        "1 line 7, col 9 to line 7, col 24 of module M: 1:0",
        "0 line 7, col 33 to line 7, col 38 of module M: 1:0",
      ],
    ],
    [
      "factorial[x + 3] = 6",
      [
        "0 line 7, col 9 to line 7, col 28 of module M: 2:0",
        "1 line 7, col 9 to line 7, col 24 of module M: 1:0",
        "0 line 7, col 33 to line 7, col 38 of module M: 1:0",
      ],
    ],
    [
      "\\A q \\in 1..3 : choose(q, x) = 1",
      [
        "0 line 7, col 25 to line 7, col 50 of module M: 2:0",
        "1 line 7, col 25 to line 7, col 40 of module M: 4:0",
        "2 line 7, col 25 to line 7, col 36 of module M: 3:0",
        "1 line 7, col 45 to line 7, col 50 of module M: 3:0",
        "2 line 7, col 45 to line 7, col 46 of module M: 2:0",
        "2 line 7, col 50 to line 7, col 50 of module M: 3:0",
        "0 line 7, col 18 to line 7, col 21 of module M: 1:0",
      ],
    ],
  ])("covers %s", async (expression, expected) => {
    expect(await getNextCoverage(COMBINATORICS, expression)).toEqual(expected);
  });

  it("chooses from 65536 elements, where TLC's table index overflows", async () => {
    expect(await printOverridden(COMBINATORICS, "choose(65536, 2)")).toBe("2147450880");
  });
});

describe("Reduce overridden in Java, as TLC does", () => {
  it.each([
    ["Half(One)", "[num |-> 1, den |-> 2]"],
    ["Half(Zero)", "[num |-> 0, den |-> 1]"],
    ["Half(Half(One))", "[num |-> 1, den |-> 4]"],
    ["Add(Half(One), Half(One))", "[num |-> 1, den |-> 1]"],
    ["Add(Half(Half(One)), Half(One))", "[num |-> 3, den |-> 4]"],
    ["Half([num |-> 4, den |-> 2])", "[num |-> 1, den |-> 1]"],
    ["Half([num |-> -4, den |-> 2])", "[num |-> -1, den |-> 1]"],
    ["Half([num |-> 3, den |-> -1])", "[num |-> 3, den |-> -2]"],
    ["Add(One, One)", "[num |-> 2, den |-> 1]"],
    ["Half([num |-> 0, den |-> 3])", "[num |-> 0, den |-> 1]"],
    ["Add([num |-> -1, den |-> 2], [num |-> 1, den |-> 2])", "[num |-> 0, den |-> 1]"],
    ["Half([num |-> 1, den |-> 1]).den", "2"],
    ["PrettyPrint(Half(Half(One)))", '"1/4"'],
    ["Half([den |-> 2, num |-> 6])", "[den |-> 2, num |-> 3]"],
    ["Half([num |-> -3, den |-> 2])", "[num |-> -3, den |-> 4]"],
    ["<<Half([num |-> 6, den |-> -4])>>", "<<[num |-> 3, den |-> -4]>>"],
    ["Add(Zero, One)", "[num |-> 1, den |-> 1]"],
  ])("reduces %s", async (expression, expected) => {
    expect(await printOverridden(DYADIC_RATIONALS, expression)).toBe(expected);
  });

  it.each([
    [
      "Half([num |-> 0, den |-> 0])",
      createJavaError(
        "Value tlc2.overrides.DyadicRationals.reduce(tlc2.value.impl.Value)",
        "/ by zero",
      ),
    ],
    ["Half([num |-> 1, den |-> 1073741824])", "Overflow when computing 1073741824*2"],
    [
      "Half([num |-> (-2147483647 - 1), den |-> 0])",
      createJavaError(
        "Value tlc2.overrides.DyadicRationals.reduce(tlc2.value.impl.Value)",
        "overflow: gcd(-2,147,483,648, 0) is 2^31",
      ),
    ],
    [
      "Half([num |-> (-2147483647 - 1), den |-> -1073741824])",
      createJavaError(
        "Value tlc2.overrides.DyadicRationals.reduce(tlc2.value.impl.Value)",
        "overflow: gcd(-2,147,483,648, -2,147,483,648) is 2^31",
      ),
    ],
    [
      'Half([num |-> "a", den |-> 1])',
      createJavaError(
        "Value tlc2.overrides.DyadicRationals.reduce(tlc2.value.impl.Value)",
        "class tlc2.value.impl.StringValue cannot be cast to class tlc2.value.impl.IntValue (tlc2.value.impl.StringValue and tlc2.value.impl.IntValue are in unnamed module of loader 'app')",
      ),
    ],
    [
      "Half([num |-> 1])",
      'Attempted to select nonexistent field "den" from the record\n[num |-> 1]\nline 43, col 28 to line 43, col 32 of module DyadicRationals',
    ],
  ])("reports %s as TLC does", async (expression, expected) => {
    expect(await printOverridden(DYADIC_RATIONALS, expression)).toBe(expected);
  });

  it.each([
    [
      "Half([num |-> x + 2, den |-> 1]).num = 1",
      [
        "0 line 7, col 9 to line 7, col 48 of module M: 2:0",
        "1 line 7, col 9 to line 7, col 44 of module M: 1:0",
        "0 line 7, col 53 to line 7, col 58 of module M: 1:0",
      ],
    ],
    [
      "Add(Half(One), [num |-> x + 1, den |-> 2]) = One",
      [
        "0 line 7, col 9 to line 7, col 56 of module M: 2:0",
        "1 line 7, col 9 to line 7, col 50 of module M: 1:0",
        "2 line 36, col 5 to line 40, col 45 of module DyadicRationals: 1:0",
        "3 line 36, col 8 to line 36, col 15 of module DyadicRationals: 1:0",
        "3 line 39, col 15 to line 39, col 74 of module DyadicRationals: 1:0",
        "3 line 38, col 15 to line 38, col 74 of module DyadicRationals: 1:0",
        "3 line 37, col 16 to line 37, col 34 of module DyadicRationals: 1:0",
        "4 line 121, col 11 to line 121, col 46 of module FiniteSetsExt: 1:0",
        "4 line 37, col 20 to line 37, col 33 of module DyadicRationals: 1:3",
        "5 line 37, col 21 to line 37, col 25 of module DyadicRationals: 1:0",
        "5 line 37, col 28 to line 37, col 32 of module DyadicRationals: 1:0",
        "3 line 40, col 8 to line 40, col 45 of module DyadicRationals: 1:0",
        "2 line 7, col 13 to line 7, col 21 of module M: 1:0",
        "2 line 7, col 24 to line 7, col 49 of module M: 1:0",
        "1 line 7, col 54 to line 7, col 56 of module M: 1:0",
        "0 line 7, col 61 to line 7, col 66 of module M: 1:0",
      ],
    ],
  ])("covers %s without the operator's definition", async (expression, expected) => {
    expect(await getNextCoverage(DYADIC_RATIONALS, expression)).toEqual(expected);
  });
});

describe("the operators of Graphs overridden in Java, as TLC does", () => {
  it.each([
    [
      "SimplePath([node |-> {1, 2, 3}, edge |-> {<<1, 2>>, <<2, 3>>, <<3, 1>>}])",
      "{ <<1>>,\n  <<2>>,\n  <<3>>,\n  <<1, 2>>,\n  <<2, 3>>,\n  <<3, 1>>,\n  <<1, 2, 3>>,\n  <<2, 3, 1>>,\n  <<3, 1, 2>> }",
    ],
    ["SimplePath([node |-> {}, edge |-> {}])", "{}"],
    [
      "SimplePath([node |-> {2, 1}, edge |-> {<<1, 1>>, <<2, 1>>, <<1, 9>>}])",
      "{<<1>>, <<2>>, <<2, 1>>}",
    ],
    [
      "SimplePath([node |-> 1..2, edge |-> {<<1>>, <<1, 2>>, <<1, 2, 3>>}])",
      "{<<1>>, <<2>>, <<1, 2>>}",
    ],
    [
      "SimplePath([node |-> 1..2, edge |-> {1, 2} \\X {1, 2}])",
      "{<<1>>, <<2>>, <<1, 2>>, <<2, 1>>}",
    ],
    [
      "SimplePath([node |-> {1, 2}, edge |-> {[q \\in {1, 2} |-> 3 - q]}])",
      "{<<1>>, <<2>>, <<2, 1>>}",
    ],
    ["SimplePath([edge |-> {<<1, 2>>}, node |-> {1, 2}, more |-> 3])", "{<<1>>, <<2>>, <<1, 2>>}"],
    ["AreConnectedIn(1, 3, [node |-> 1..4, edge |-> {<<1, 2>>, <<2, 3>>}])", "TRUE"],
    ["AreConnectedIn(3, 1, [node |-> 1..4, edge |-> {<<1, 2>>, <<2, 3>>}])", "FALSE"],
    ["AreConnectedIn(1, 1, [node |-> 1..4, edge |-> {<<1, 2>>, <<2, 3>>}])", "TRUE"],
    ["AreConnectedIn(4, 4, [node |-> 1..4, edge |-> {<<1, 2>>, <<2, 3>>}])", "TRUE"],
    ["AreConnectedIn(1, 4, [node |-> 1..4, edge |-> {<<1, 2>>, <<2, 3>>}])", "FALSE"],
    ["AreConnectedIn(9, 9, [node |-> 1..4, edge |-> {<<1, 2>>, <<2, 3>>}])", "FALSE"],
    ["AreConnectedIn(9, 1, [node |-> 1..4, edge |-> {<<1, 2>>, <<2, 3>>}])", "FALSE"],
    ["AreConnectedIn(1, 9, [node |-> 1..4, edge |-> {<<1, 2>>, <<2, 3>>}])", "FALSE"],
    ['AreConnectedIn(1, "x", [node |-> {}, edge |-> {}])', "FALSE"],
    ["AreConnectedIn(1, 2, [node |-> {1, 2}, edge |-> {1, 2}])", "FALSE"],
    ["AreConnectedIn(1, 1, [node |-> 1..3, edge |-> {<<1, 2>>, {2, 3}}])", "TRUE"],
    ["AreConnectedIn(9, 1, [node |-> 1..3, edge |-> {<<1, 2>>, {2, 3}}])", "FALSE"],
    ["IsStronglyConnected([node |-> {1, 2, 3}, edge |-> {<<1, 2>>, <<2, 3>>, <<3, 1>>}])", "TRUE"],
    ["IsStronglyConnected([node |-> {1, 2, 3}, edge |-> {<<1, 2>>, <<2, 3>>}])", "FALSE"],
    ["IsStronglyConnected([node |-> {1, 2, 3}, edge |-> {<<2, 1>>, <<3, 2>>}])", "FALSE"],
    ["IsStronglyConnected([node |-> {}, edge |-> {}])", "TRUE"],
    ["IsStronglyConnected([node |-> {}, edge |-> {<<1, 2>>, {2, 3}}])", "TRUE"],
    ["IsStronglyConnected([node |-> {1}, edge |-> {}])", "TRUE"],
    ["IsStronglyConnected([node |-> {1, 2}, edge |-> {<<1, 2>>, <<2, 1>>, <<2, 7>>}])", "TRUE"],
    ["IsStronglyConnected([node |-> {1, 2}, edge |-> {<<1, 2>>, <<2, 7>>, <<7, 1>>}])", "FALSE"],
    ["IsStronglyConnected([node |-> SUBSET {1}, edge |-> {<<{}, {1}>>, <<{1}, {}>>}])", "TRUE"],
    [
      "Cardinality({G \\in DirectedSubgraph([node |-> {1, 2}, edge |-> {<<1, 2>>, <<2, 1>>}]) : IsStronglyConnected(G)})",
      "4",
    ],
  ])("computes %s", async (expression, expected) => {
    expect(await printOverridden(GRAPHS, expression)).toBe(expected);
  });

  it.each([
    [
      "SimplePath(3)",
      "The first argument of SimplePath should be a graph record with a node and an edge field, but instead it is:\n3",
    ],
    [
      "AreConnectedIn(1, 1, 3)",
      "The third argument of AreConnectedIn should be a graph record with a node and an edge field, but instead it is:\n3",
    ],
    [
      "IsStronglyConnected(3)",
      "The first argument of IsStronglyConnected should be a graph record with a node and an edge field, but instead it is:\n3",
    ],
    [
      "AreConnectedIn(1, 1, [node |-> {1}])",
      "The third argument of AreConnectedIn should be a graph record whose edge field is a set, but instead it is:\n[node |-> {1}]",
    ],
    [
      "AreConnectedIn(1, 1, [edge |-> {}])",
      "The third argument of AreConnectedIn should be a graph record whose node field is a set, but instead it is:\n[edge |-> {}]",
    ],
    [
      "SimplePath([node |-> 3, edge |-> {}])",
      "The first argument of SimplePath should be a graph record whose node field is a set, but instead it is:\n[node |-> 3, edge |-> {}]",
    ],
    [
      "AreConnectedIn(1, 1, [node |-> {1}, edge |-> 4])",
      "The third argument of AreConnectedIn should be a graph record whose edge field is a set, but instead it is:\n[node |-> {1}, edge |-> 4]",
    ],
    [
      "SimplePath([node |-> {1}, edge |-> Nat])",
      "The first argument of SimplePath should be a graph record whose edge field is a set, but instead it is:\n[node |-> {1}, edge |-> Nat]",
    ],
    [
      "SimplePath([node |-> {1, 2}, edge |-> {<<1, {}>>}])",
      createJavaError(
        "Value tlc2.overrides.Graphs.simplePath(tlc2.value.impl.Value)",
        "Attempted to compare the set {} with the value:\n2",
      ),
    ],
    [
      'AreConnectedIn("a", 1, [node |-> {1, 2}, edge |-> {}])',
      createJavaError(
        "Value tlc2.overrides.Graphs.areConnectedIn(tlc2.value.impl.Value,tlc2.value.impl.Value,tlc2.value.impl.Value)",
        'Attempted to compare string "a" with non-string:\n2',
      ),
    ],
    [
      'AreConnectedIn(1, "a", [node |-> {1, 2}, edge |-> {}])',
      createJavaError(
        "Value tlc2.overrides.Graphs.areConnectedIn(tlc2.value.impl.Value,tlc2.value.impl.Value,tlc2.value.impl.Value)",
        'Attempted to compare string "a" with non-string:\n2',
      ),
    ],
    [
      "IsStronglyConnected([node |-> {1, {}}, edge |-> {}])",
      createJavaError(
        "Value tlc2.overrides.Graphs.isStronglyConnected(tlc2.value.impl.Value)",
        "Attempted to compare the set {} with the value:\n1",
      ),
    ],
    [
      "SimplePath([node |-> {1, 2}, edge |-> {<<1, 2>>, 3}])",
      createJavaError(
        "Value tlc2.overrides.Graphs.simplePath(tlc2.value.impl.Value)",
        "Attempted to compare integer 3 with non-integer:\n<<1, 2>>",
      ),
    ],
    [
      "IsStronglyConnected([node |-> {1, 2}, edge |-> {<<a, a>> : a \\in 1..2} \\cup {<<1, TRUE>>}])",
      "Attempted to check equality of integer 1 with non-integer:\nTRUE",
    ],
  ])("reports %s as AbstractGraphs does", async (expression, expected) => {
    expect(await printOverridden(GRAPHS, expression)).toBe(expected);
  });

  it.each([
    [
      "SimplePath([node |-> {x, 1}, edge |-> {<<x, 1>>}]) # {}",
      [
        "0 line 7, col 9 to line 7, col 63 of module M: 2:0",
        "1 line 7, col 9 to line 7, col 58 of module M: 1:0",
        "2 line 7, col 20 to line 7, col 57 of module M: 1:0",
        "3 line 7, col 30 to line 7, col 35 of module M: 1:3",
        "4 line 7, col 31 to line 7, col 31 of module M: 1:0",
        "3 line 7, col 47 to line 7, col 56 of module M: 1:2",
        "4 line 7, col 48 to line 7, col 55 of module M: 1:0",
        "1 line 7, col 62 to line 7, col 63 of module M: 1:0",
        "0 line 7, col 68 to line 7, col 73 of module M: 1:0",
      ],
    ],
    [
      "AreConnectedIn(x, 1, [node |-> {x, 1}, edge |-> {<<x, 1>>}])",
      [
        "0 line 7, col 9 to line 7, col 68 of module M: 1:0",
        "1 line 7, col 24 to line 7, col 24 of module M: 1:0",
        "1 line 7, col 30 to line 7, col 67 of module M: 1:0",
        "2 line 7, col 31 to line 7, col 45 of module M: 1:0",
        "2 line 7, col 57 to line 7, col 66 of module M: 1:2",
        "3 line 7, col 58 to line 7, col 65 of module M: 1:0",
        "0 line 7, col 73 to line 7, col 78 of module M: 1:0",
      ],
    ],
    [
      "IsStronglyConnected([node |-> {x, 1}, edge |-> {<<x, 1>>, <<1, x>>}])",
      [
        "0 line 7, col 9 to line 7, col 77 of module M: 1:0",
        "1 line 7, col 29 to line 7, col 76 of module M: 1:0",
        "2 line 7, col 39 to line 7, col 44 of module M: 1:1",
        "3 line 7, col 40 to line 7, col 40 of module M: 1:0",
        "2 line 7, col 56 to line 7, col 75 of module M: 1:6",
        "3 line 7, col 57 to line 7, col 64 of module M: 1:0",
        "3 line 7, col 67 to line 7, col 74 of module M: 1:0",
        "0 line 7, col 82 to line 7, col 87 of module M: 1:0",
      ],
    ],
    [
      "IsStronglyConnected([node |-> SUBSET {x}, edge |-> (SUBSET {x}) \\X (SUBSET {x})])",
      [
        "0 line 7, col 9 to line 7, col 89 of module M: 1:0",
        "1 line 7, col 29 to line 7, col 88 of module M: 1:0",
        "2 line 7, col 39 to line 7, col 48 of module M: 1:5",
        "3 line 7, col 46 to line 7, col 48 of module M: 1:0",
        "2 line 7, col 60 to line 7, col 87 of module M: 1:46",
        "3 line 7, col 61 to line 7, col 70 of module M: 1:0",
        "3 line 7, col 77 to line 7, col 86 of module M: 1:0",
        "0 line 7, col 94 to line 7, col 99 of module M: 1:0",
      ],
    ],
    [
      "SimplePath([node |-> {q \\in {1, 2, 3} : q > x + 1}, edge |-> {2, 3} \\X {2, 3}]) # {}",
      [
        "0 line 7, col 9 to line 7, col 92 of module M: 2:0",
        "1 line 7, col 9 to line 7, col 87 of module M: 1:0",
        "2 line 7, col 20 to line 7, col 86 of module M: 1:0",
        "3 line 7, col 30 to line 7, col 58 of module M: 1:3",
        "4 line 7, col 49 to line 7, col 57 of module M: 3:0",
        "4 line 7, col 37 to line 7, col 45 of module M: 1:4",
        "3 line 7, col 70 to line 7, col 85 of module M: 1:29",
        "4 line 7, col 70 to line 7, col 75 of module M: 1:6",
        "4 line 7, col 80 to line 7, col 85 of module M: 1:14",
        "1 line 7, col 91 to line 7, col 92 of module M: 1:0",
        "0 line 7, col 97 to line 7, col 102 of module M: 1:0",
      ],
    ],
  ])("covers %s without the operator's definition", async (expression, expected) => {
    expect(await getNextCoverage(GRAPHS, expression)).toEqual(expected);
  });
});

describe("the operators of UndirectedGraphs overridden in Java, as TLC does", () => {
  it.each([
    [
      "SimplePath([node |-> {x, 1}, edge |-> {{x, 1}}]) # {}",
      [
        "0 line 7, col 9 to line 7, col 61 of module M: 2:0",
        "1 line 7, col 9 to line 7, col 56 of module M: 1:0",
        "2 line 7, col 20 to line 7, col 55 of module M: 1:0",
        "3 line 7, col 30 to line 7, col 35 of module M: 1:3",
        "4 line 7, col 31 to line 7, col 31 of module M: 1:0",
        "3 line 7, col 47 to line 7, col 54 of module M: 1:2",
        "4 line 7, col 48 to line 7, col 53 of module M: 1:2",
        "5 line 7, col 49 to line 7, col 49 of module M: 1:0",
        "1 line 7, col 60 to line 7, col 61 of module M: 1:0",
        "0 line 7, col 66 to line 7, col 71 of module M: 1:0",
      ],
    ],
    [
      "AreConnectedIn(x, 1, [node |-> {x, 1}, edge |-> {{x, 1}}])",
      [
        "0 line 7, col 9 to line 7, col 66 of module M: 1:0",
        "1 line 7, col 24 to line 7, col 24 of module M: 1:0",
        "1 line 7, col 30 to line 7, col 65 of module M: 1:0",
        "2 line 7, col 31 to line 7, col 45 of module M: 1:0",
        "2 line 7, col 57 to line 7, col 64 of module M: 1:2",
        "3 line 7, col 58 to line 7, col 63 of module M: 1:2",
        "4 line 7, col 59 to line 7, col 59 of module M: 1:0",
        "0 line 7, col 71 to line 7, col 76 of module M: 1:0",
      ],
    ],
    [
      "ConnectedComponents([node |-> {x, 1}, edge |-> {{x, 1}}]) # {}",
      [
        "0 line 7, col 9 to line 7, col 70 of module M: 2:0",
        "1 line 7, col 9 to line 7, col 65 of module M: 1:0",
        "2 line 7, col 29 to line 7, col 64 of module M: 1:0",
        "3 line 7, col 39 to line 7, col 44 of module M: 1:6",
        "4 line 7, col 40 to line 7, col 40 of module M: 1:0",
        "3 line 7, col 56 to line 7, col 63 of module M: 1:2",
        "4 line 7, col 57 to line 7, col 62 of module M: 1:2",
        "5 line 7, col 58 to line 7, col 58 of module M: 1:0",
        "1 line 7, col 69 to line 7, col 70 of module M: 1:0",
        "0 line 7, col 75 to line 7, col 80 of module M: 1:0",
      ],
    ],
    [
      "ConnectedComponents([node |-> SUBSET {x}, edge |-> SUBSET SUBSET {x}]) # {}",
      [
        "0 line 7, col 9 to line 7, col 83 of module M: 2:0",
        "1 line 7, col 9 to line 7, col 78 of module M: 1:0",
        "2 line 7, col 29 to line 7, col 77 of module M: 1:0",
        "3 line 7, col 39 to line 7, col 48 of module M: 1:10",
        "4 line 7, col 46 to line 7, col 48 of module M: 1:0",
        "3 line 7, col 60 to line 7, col 76 of module M: 1:19",
        "4 line 7, col 67 to line 7, col 76 of module M: 1:4",
        "5 line 7, col 74 to line 7, col 76 of module M: 1:0",
        "1 line 7, col 82 to line 7, col 83 of module M: 1:0",
        "0 line 7, col 88 to line 7, col 93 of module M: 1:0",
      ],
    ],
  ])("covers %s without the operator's definition", async (expression, expected) => {
    expect(await getNextCoverage(UNDIRECTED_GRAPHS, expression)).toEqual(expected);
  });
});

describe.each([undefined, 1])("a kSubset whose finite check fails with coverage %s", (coverage) => {
  it.each<[string, string[]]>([
    [
      "kSubset(1, UNION {1, 2})",
      [
        "Line 7, column 9 to line 7, column 58 in M",
        "Line 7, column 9 to line 7, column 14 in M",
        "Line 7, column 19 to line 7, column 58 in M",
        "Line 7, column 39 to line 7, column 50 in M",
      ],
    ],
    [
      "kSubset(1, UNION {{1}, 2})",
      [
        "Line 7, column 9 to line 7, column 60 in M",
        "Line 7, column 9 to line 7, column 14 in M",
        "Line 7, column 19 to line 7, column 60 in M",
        "Line 7, column 39 to line 7, column 52 in M",
        "Line 7, column 45 to line 7, column 52 in M",
      ],
    ],
    [
      "kSubset(1, [1..2 -> UNION {1}])",
      [
        "Line 7, column 9 to line 7, column 65 in M",
        "Line 7, column 9 to line 7, column 14 in M",
        "Line 7, column 19 to line 7, column 65 in M",
        "Line 7, column 39 to line 7, column 57 in M",
        "Line 7, column 48 to line 7, column 56 in M",
      ],
    ],
    [
      "kSubset(1, Nat \\cap Int)",
      [
        "Line 7, column 9 to line 7, column 58 in M",
        "Line 7, column 9 to line 7, column 14 in M",
        "Line 7, column 19 to line 7, column 58 in M",
        "Line 7, column 39 to line 7, column 50 in M",
      ],
    ],
  ])("frames the sets of %s that TLC asks whether they are finite", async (set, callStack) => {
    const result = await checkOverridden(
      FINITE_SETS,
      `VARIABLE x\nInit == x = 0\nNext == x' = 0 /\\ \\E e \\in ${set} : TRUE`,
      "INIT Init\nNEXT Next",
      OVERRIDDEN_MODULES,
      coverage,
    );
    expect(formatCallStackLines(result)).toEqual(callStack);
  });
});

describe("a SUBSET that a state holds once a fingerprint converted it, as TLC does", () => {
  it.each([
    ["\\A z \\in y : TRUE", 8],
    ["[z \\in y |-> 1] # <<>>", 8],
    ["(CHOOSE z \\in y : TRUE) = {}", 4],
    ["(y \\cup y) = y", 18],
  ])("charges the subsets that %s draws", async (guard, cost) => {
    expect(await getInitCoverage(FINITE_SETS, "SUBSET [a : {1}]", guard)).toEqual([
      "0 line 6, col 18 to line 6, col 37 of module M: 1:0",
      `1 line 6, col 22 to line 6, col 37 of module M: 1:${cost}`,
      "2 line 6, col 29 to line 6, col 37 of module M: 1:2",
    ]);
  });
});
