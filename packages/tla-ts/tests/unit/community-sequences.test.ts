import { describe, expect, it } from "vite-plus/test";
import { check } from "../../src/parallel";
import {
  checkOverridden,
  createJavaError,
  getNextCoverage,
  OVERRIDDEN_MODULES,
  printOverridden,
} from "./override-harness";

const MODULES = "FiniteSetsExt, SequencesExt, Functions, TLC, Integers, Sequences, FiniteSets";

const FOLD_SET =
  "Value tlc2.overrides.FiniteSetsExt.foldSet(tlc2.value.impl.OpValue,tlc2.value.impl.Value,tlc2.value.impl.Enumerable)";

describe("check overrides Functions, SequencesExt and FoldSet in Java when CommunityModules is on the class path, as TLC does", () => {
  it.each([
    ['SelectInSeq(<<1, "a">>, LAMBDA e : e > 0)', "1"],
    ['SelectLastInSeq(<<"a", 1>>, LAMBDA e : e > 0)', "2"],
    ["SelectInSeq([x \\in 1..3 |-> x * 2], LAMBDA e : e = 4)", "2"],
    ["SelectInSeq(<<1, 2>>, IsB)", "2"],
    [
      "<<SelectInSubSeq(<<1, 2, 3>>, 3, 2, LAMBDA e : TRUE), SelectInSubSeq(<<1, 2, 3, 2>>, 2, 3, LAMBDA e : e = 2), SelectInSubSeq(<<1, 2, 3, 2>>, 3, 3, LAMBDA e : e = 2), SelectLastInSubSeq(<<1, 2, 3, 2>>, 2, 3, LAMBDA e : e = 2), SelectLastInSubSeq(<<1, 2, 3, 2>>, 1, 4, LAMBDA e : e = 2), SelectLastInSubSeq(<<1>>, 5, 3, LAMBDA e : e = 2)>>",
      "<<0, 2, 0, 2, 4, 0>>",
    ],
    ['SelectInSubSeq(<<1, 2, "a">>, 1, 3, LAMBDA e : e > 0)', "1"],
  ])("stops %s at the first element that passes the test", async (expression, expected) => {
    expect(await printOverridden(MODULES, expression)).toBe(expected);
  });

  it("evaluates the definition of SelectInSeq without the override, which tests each element", async () => {
    expect(await printOverridden(MODULES, 'SelectInSeq(<<1, "a">>, LAMBDA e : e > 0)', [])).toBe(
      'The first argument of > should be an integer, but instead it is:\n"a"',
    );
  });

  it.each([
    [
      '<<IsPrefix("ab", "abc"), IsPrefix("b", "abc"), IsPrefix("", ""), IsPrefix(<<1, "a">>, <<2, 3>>), IsPrefix(<<1>>, <<1, 2>>), IsPrefix(<<1, 2, 3>>, <<1, 2>>), IsPrefix(<<>>, <<>>), IsPrefix([x \\in 1..2 |-> x], <<1, 2, "c">>)>>',
      "<<TRUE, FALSE, TRUE, FALSE, TRUE, FALSE, TRUE, TRUE>>",
    ],
    [
      '<<IsInjective(<<1, 1, "a">>), IsInjective(<<>>), IsInjective(<<1, 2>>), IsInjective([a |-> 1, b |-> 2]), IsInjective([a |-> 1, b |-> 1]), IsInjective([x \\in {3, 4} |-> x]), IsInjective([x \\in {3, 4} |-> 1]), IsInjective([x \\in 1..3 |-> 4 - x]), IsInjective([x \\in BOOLEAN |-> x])>>',
      "<<FALSE, TRUE, TRUE, TRUE, FALSE, TRUE, FALSE, TRUE, TRUE>>",
    ],
    ["IsInjective([a : {1}, b : {2}])", "TRUE"],
    ['IsInjective([x \\in {3, 4, 5} |-> <<x, IF x = 4 THEN "a" ELSE 1>>])', "TRUE"],
    ["IsInjective([a : {1}, b : {1}])", "FALSE"],
    [
      '<<AntiFunction([a |-> 1, b |-> 0, c |-> 1]), AntiFunction(<<3, 2, 3>>), AntiFunction(<<>>), AntiFunction([x \\in 1..3 |-> x + 1]), AntiFunction([x \\in {"q"} |-> x])>>',
      '<< (0 :> "b" @@ 1 :> "a"),\n   (2 :> 2 @@ 3 :> 1),\n   <<>>,\n   (2 :> 1 @@ 3 :> 2 @@ 4 :> 3),\n   [q |-> "q"] >>',
    ],
    ["AntiFunction(<<{2, 1}, {1, 2}>>)", "({1, 2} :> 1)"],
    [
      "<<FoldFunction(LAMBDA x, y : x + y, 0, <<1, 2, 3>>), FoldFunction(LAMBDA x, y : <<x, y>>, <<>>, <<1, 2, 3>>), FoldFunction(LAMBDA x, y : <<x, y>>, <<>>, [b |-> 1, a |-> 2, c |-> 3]), FoldFunction(LAMBDA x, y : <<x, y>>, <<>>, [x \\in {3, 1, 2} |-> x]), FoldFunction(LAMBDA x, y : <<x, y>>, <<>>, <<>>)>>",
      "<< 6,\n   <<3, <<2, <<1, <<>>>>>>>>,\n   <<3, <<2, <<1, <<>>>>>>>>,\n   <<3, <<2, <<1, <<>>>>>>>>,\n   <<>> >>",
    ],
    [
      'FoldFunction(LAMBDA x, y : <<x, y>>, <<>>, ("z" :> 1 @@ "b" :> 2 @@ "a" :> 3))',
      "<<1, <<2, <<3, <<>>>>>>>>",
    ],
    ["FoldFunctionOnSet(LAMBDA x, y : <<x, y>>, <<>>, <<4, 5, 6>>, {3, 1})", "<<6, <<4, <<>>>>>>"],
    [
      'FoldFunctionOnSet(LAMBDA x, y : <<x, y>>, <<>>, [a |-> 1, b |-> 2], {"b", "a"})',
      "<<2, <<1, <<>>>>>>",
    ],
    [
      "FoldFunctionOnSet(LAMBDA x, y : <<x, y>>, <<>>, [x \\in Nat |-> x + 1], {3, 1, 2})",
      "<<4, <<3, <<2, <<>>>>>>>>",
    ],
    [
      "FoldFunctionOnSet(LAMBDA x, y : <<x, y>>, <<>>, <<4, 5, 6>>, {4 - x : x \\in {3, 2, 1}})",
      "<<6, <<5, <<4, <<>>>>>>>>",
    ],
    [
      "<<FoldSeq(LAMBDA x, y : <<x, y>>, <<>>, <<1, 2>>), FoldLeft(LAMBDA x, y : <<x, y>>, <<>>, <<1, 2>>), FoldRight(LAMBDA x, y : <<x, y>>, <<1, 2>>, <<>>), FoldLeftDomain(LAMBDA x, y : <<x, y>>, <<>>, <<5, 6>>), FoldRightDomain(LAMBDA x, y : <<x, y>>, <<5, 6>>, <<>>)>>",
      "<< <<2, <<1, <<>>>>>>,\n   <<<<<<>>, 1>>, 2>>,\n   <<1, <<2, <<>>>>>>,\n   <<<<<<>>, 1>>, 2>>,\n   <<1, <<2, <<>>>>>> >>",
    ],
    [
      '<<SetToSeq({3, 1, 2}), SetToSeq({}), SetToSeq(1..3), SetToSeq({"b", "a"}), SetToSeq([1..2 -> {0, 1}]), SetToSeq(SUBSET {1, 2})>>',
      '<< <<1, 2, 3>>,\n   <<>>,\n   <<1, 2, 3>>,\n   <<"a", "b">>,\n   <<<<0, 0>>, <<0, 1>>, <<1, 0>>, <<1, 1>>>>,\n   <<{}, {1}, {2}, {1, 2}>> >>',
    ],
    [
      "SetToSeqs({1, 2, 3})",
      "{<<1, 2, 3>>, <<1, 3, 2>>, <<2, 1, 3>>, <<2, 3, 1>>, <<3, 1, 2>>, <<3, 2, 1>>}",
    ],
    ["SetToSeqs({})", "{<<>>}"],
    [
      "<<Cardinality(SetToSeqs(1..4)), SetToSeqs(1..3) = {<<1,2,3>>}, SetToAllKPermutations({1, 2})>>",
      "<<24, FALSE, {<<>>, <<1>>, <<2>>, <<1, 2>>, <<2, 1>>}>>",
    ],
    [
      "<<Contains(<<1, 2>>, 2), Contains(<<1, 2>>, 3), Contains(<<>>, 1), Contains([x \\in 1..2 |-> x], 1)>>",
      "<<TRUE, FALSE, FALSE, TRUE>>",
    ],
    ['LongestCommonPrefix({"b", "abc"})', '""'],
    ["LongestCommonPrefix({<<1, 2, 3>>, <<1, 2>>})", "<<1, 2>>"],
    ['LongestCommonPrefix({"zz", "zzz", "zzab"})', '"zz"'],
    [
      '<<ReplaceFirstSubSeq("x", "b", "abcb"), ReplaceFirstSubSeq("x", "", "abc"), ReplaceFirstSubSeq("", "b", "abcb"), ReplaceFirstSubSeq("x", "q", "abcb"), ReplaceAllSubSeqs("x", "b", "abcb"), ReplaceAllSubSeqs("x", "", "abc"), ReplaceAllSubSeqs("x", "", ""), ReplaceAllSubSeqs("", "b", "abcb"), ReplaceAllSubSeqs("bb", "b", "bab"), ReplaceAllSubSeqs("$1$&", "b", "bab"), ReplaceFirstSubSeq("$1$&", "b", "bab")>>',
      '<< "axcb",\n   "xabc",\n   "acb",\n   "abcb",\n   "axcx",\n   "xaxbxc",\n   "x",\n   "ac",\n   "bbabb",\n   "$1$&a$1$&",\n   "$1$&ab" >>',
    ],
    [
      "<<ReplaceFirstSubSeq(<<9>>, <<2>>, <<1, 2, 2>>), ReplaceAllSubSeqs(<<9>>, <<2>>, <<1, 2, 2>>), ReplaceAllSubSeqs(<<9>>, <<>>, <<1, 2>>)>>",
      "<<<<1, 9, 2>>, <<1, 9, 9>>, <<9, 1, 9, 2>>>>",
    ],
    [
      'ReplaceFirstSubSeq(IF PrintT("r") THEN <<9>> ELSE 1, IF PrintT("s") THEN <<2>> ELSE 1, IF PrintT("t") THEN <<1, 2>> ELSE 1)',
      '"r"\n"s"\n"t"\n"s"\n"t"\n"r"\n<<1, 9>>',
    ],
    [
      '<<RemoveFirst(<<1, 2, 1>>, 1), RemoveFirst(<<1, 2>>, 3), RemoveFirst(<<>>, 3), RemoveFirstMatch(<<1, 2, 1>>, LAMBDA e : e = 2), RemoveFirstMatch(<<1, 2, 1>>, LAMBDA e : e = 5), RemoveFirstMatch(<<1, "a">>, LAMBDA e : e = 1)>>',
      '<<<<2, 1>>, <<1, 2>>, <<>>, <<1, 1>>, <<1, 2, 1>>, <<"a">>>>',
    ],
    ['RemoveFirst(<<1, 2, "a">>, 1)', '<<2, "a">>'],
    [
      "<<Suffixes(<<1, 2, 3>>), Suffixes(<<>>), Suffixes(<<2, 1>>), AllSubSeqs(<<1, 2>>), AllSubSeqs(<<>>), AllSubSeqs(<<1, 1>>), Cardinality(AllSubSeqs(<<1, 1, 2>>)), Suffixes(<<1, 1>>)>>",
      "<< {<<>>, <<3>>, <<2, 3>>, <<1, 2, 3>>},\n   {<<>>},\n   {<<>>, <<1>>, <<2, 1>>},\n   {<<>>, <<1>>, <<2>>, <<1, 2>>},\n   {<<>>},\n   {<<>>, <<1>>, <<1, 1>>},\n   6,\n   {<<>>, <<1>>, <<1, 1>>} >>",
    ],
    ['Suffixes(<<1, "a">>)', '{<<>>, <<"a">>, <<1, "a">>}'],
    [
      "<<Suffixes(<<1, 2>>) = {<<>>, <<2>>, <<1, 2>>}, <<2>> \\in Suffixes(<<1, 2>>), Cardinality(Suffixes(<<1, 2>>))>>",
      "<<TRUE, TRUE, 3>>",
    ],
  ])("evaluates %s", async (expression, expected) => {
    expect(await printOverridden(MODULES, expression)).toBe(expected);
  });

  it("reports a NullPointerException of an override as an EvalException, as TLC's MethodValue#eval does", async () => {
    const result = await checkOverridden(
      MODULES,
      'VARIABLE x\nInit == x = 0\nNext == x\' = IsPrefix(<<1>>, "")',
      "INIT Init\nNEXT Next",
      OVERRIDDEN_MODULES,
      1,
    );
    expect([result.failure?.message, result.failure?.exitCode]).toEqual([
      createJavaError(
        "Value tlc2.overrides.SequencesExt.isPrefix(tlc2.value.impl.Value,tlc2.value.impl.Value)",
        'Cannot invoke "tlc2.value.impl.TupleValue.size()" because "<local3>" is null',
      ),
      255,
    ]);
  });

  it("finds the common prefix of strings that TLC's longestCommonPrefix reads past the end of", async () => {
    expect(
      await printOverridden(
        MODULES,
        '<<LongestCommonPrefix({"longer", "lo", "long"}), LongestCommonPrefix({"a", ""})>>',
      ),
    ).toBe('<<"lo", "">>');
  });

  it.each([
    [
      "SelectInSeq(3, LAMBDA e : e > 0)",
      "The first argument of SelectInSeq should be a sequence, but instead it is:\n3",
    ],
    [
      "SelectInSeq(<<1>>, LAMBDA e : e)",
      "The third argument of SelectInSeq should be a boolean-valued operator, but instead it is:\n<Operator LAMBDA>",
    ],
    [
      "SelectLastInSeq(<<1>>, LAMBDA e : e)",
      "The third argument of SelectLastInSeq should be a boolean-valued function, but instead it is:\n<Operator LAMBDA>",
    ],
    [
      'SelectInSeq(<<1>>, LAMBDA e : e > "a")',
      'The second argument of > should be an integer, but instead it is:\n"a"',
    ],
    [
      "SelectInSeq(<<1, 2>>, NotBool)",
      "The third argument of SelectInSeq should be a boolean-valued operator, but instead it is:\n<Operator NotBool>",
    ],
    [
      'SelectInSeq(<<"a">>, LAMBDA e : CHOOSE q \\in {e} : q = 1)',
      createJavaError(
        "Value tlc2.overrides.SequencesExt.selectInSeq(tlc2.value.impl.Value,tlc2.value.impl.OpValue)",
        'Attempted to check equality of string "a" with non-string:\n1',
      ),
    ],
    [
      "SelectInSubSeq(<<1, 2>>, 0, 1, LAMBDA e : TRUE)",
      "The second argument of SelectInSubSeq must be in the domain of its first argument:\n<<1, 2>>\n, but instead it is\n0",
    ],
    [
      "SelectInSubSeq(<<1, 2>>, 1, 3, LAMBDA e : TRUE)",
      "The third argument of SelectInSubSeq must be in the domain of its first argument:\n<<1, 2>>\n, but instead it is\n3",
    ],
    [
      'SelectInSubSeq(<<1, 2>>, "a", 3, LAMBDA e : TRUE)',
      'The second argument of SelectInSubSeq should be a natural, but instead it is:\n"a"',
    ],
    [
      'SelectInSubSeq(<<1, 2>>, 1, "b", LAMBDA e : TRUE)',
      'The third argument of SelectInSubSeq should be a natural, but instead it is:\n"b"',
    ],
    [
      'SelectInSubSeq(2, 1, "b", LAMBDA e : TRUE)',
      "The first argument of SelectInSubSeq should be a sequence, but instead it is:\n2",
    ],
    [
      "SelectLastInSubSeq(<<1, 2>>, 0, 1, LAMBDA e : TRUE)",
      "The second argument of SelectLastInSubSeq must be in the domain of its first argument:\n<<1, 2>>\n, but instead it is\n0",
    ],
    [
      "SelectLastInSubSeq(<<1, 2>>, 1, 3, LAMBDA e : TRUE)",
      "The third argument of SelectLastInSubSeq must be in the domain of its first argument:\n<<1, 2>>\n, but instead it is\n3",
    ],
    [
      'SelectLastInSubSeq(<<1, 2>>, "a", 3, LAMBDA e : TRUE)',
      'The second argument of SelectLastInSubSeq should be a natural, but instead it is:\n"a"',
    ],
    [
      'SelectLastInSubSeq(<<1, 2>>, 1, "b", LAMBDA e : TRUE)',
      'The third argument of SelectLastInSubSeq should be a natural, but instead it is:\n"b"',
    ],
    [
      'SelectLastInSubSeq(2, 1, "b", LAMBDA e : TRUE)',
      "The first argument of SelectLastInSubSeq should be a sequence, but instead it is:\n2",
    ],
    [
      'IsPrefix(<<"a">>, <<1>>)',
      createJavaError(
        "Value tlc2.overrides.SequencesExt.isPrefix(tlc2.value.impl.Value,tlc2.value.impl.Value)",
        'Attempted to check equality of string "a" with non-string:\n1',
      ),
    ],
    [
      'IsPrefix(<<1>>, <<"a">>)',
      createJavaError(
        "Value tlc2.overrides.SequencesExt.isPrefix(tlc2.value.impl.Value,tlc2.value.impl.Value)",
        'Attempted to check equality of integer 1 with non-integer:\n"a"',
      ),
    ],
    [
      'IsPrefix("ab", <<1>>)',
      createJavaError(
        "Value tlc2.overrides.SequencesExt.isPrefix(tlc2.value.impl.Value,tlc2.value.impl.Value)",
        'Cannot invoke "tlc2.value.impl.TupleValue.size()" because "<local2>" is null',
      ),
    ],
    [
      "IsPrefix(<<1>>, 3)",
      createJavaError(
        "Value tlc2.overrides.SequencesExt.isPrefix(tlc2.value.impl.Value,tlc2.value.impl.Value)",
        'Cannot invoke "tlc2.value.impl.TupleValue.size()" because "<local3>" is null',
      ),
    ],
    ["IsInjective(3)", "The argument of IsInjective should be a function, but instead it is:\n3"],
    [
      'IsInjective(<<1, "a">>)',
      createJavaError(
        "BoolValue tlc2.overrides.Functions.IsInjective(tlc2.value.impl.Value)",
        'Attempted to check equality of integer 1 with non-integer:\n"a"',
      ),
    ],
    [
      'IsInjective([x \\in {1,2} |-> IF x = 1 THEN 1 ELSE "a"])',
      createJavaError(
        "BoolValue tlc2.overrides.Functions.IsInjective(tlc2.value.impl.Value)",
        'Attempted to compare string "a" with non-string:\n1',
      ),
    ],
    [
      'IsInjective([x \\in {3, 4} |-> IF x = 3 THEN 1 ELSE "a"])',
      createJavaError(
        "BoolValue tlc2.overrides.Functions.IsInjective(tlc2.value.impl.Value)",
        'Attempted to check equality of integer 1 with non-integer:\n"a"',
      ),
    ],
    [
      'IsInjective([a |-> 1, b |-> "x"])',
      createJavaError(
        "BoolValue tlc2.overrides.Functions.IsInjective(tlc2.value.impl.Value)",
        'Attempted to check equality of integer 1 with non-integer:\n"x"',
      ),
    ],
    [
      'IsInjective(1 :> 2 @@ 2 :> "b")',
      createJavaError(
        "BoolValue tlc2.overrides.Functions.IsInjective(tlc2.value.impl.Value)",
        'Attempted to compare string "b" with non-string:\n2',
      ),
    ],
    [
      'IsInjective([x \\in {1, 2, 3} |-> IF x = 1 THEN "b" ELSE IF x = 2 THEN 1 ELSE "b"])',
      createJavaError(
        "BoolValue tlc2.overrides.Functions.IsInjective(tlc2.value.impl.Value)",
        'Attempted to compare integer 1 with non-integer:\n"b"',
      ),
    ],
    [
      'IsInjective([a : {1}, b : {"a"}])',
      createJavaError(
        "BoolValue tlc2.overrides.Functions.IsInjective(tlc2.value.impl.Value)",
        'Attempted to check equality of integer 1 with non-integer:\n"a"',
      ),
    ],
    [
      "IsInjective([x \\in Nat |-> x])",
      createJavaError(
        "BoolValue tlc2.overrides.Functions.IsInjective(tlc2.value.impl.Value)",
        "To convert a function of form [x \\in S |-> f(x)] to a tuple, the set S must be enumerable.",
      ),
    ],
    [
      "AntiFunction(3)",
      "The argument of AntiFunction should be a functions, but instead it is:\n3",
    ],
    [
      'AntiFunction(<<1, "a">>)',
      createJavaError(
        "Value tlc2.overrides.Functions.antiFunction(tlc2.value.impl.Value)",
        'Attempted to compare string "a" with non-string:\n1',
      ),
    ],
    [
      "FoldFunction(LAMBDA x, y : x + y, 0, 3)",
      "The third argument of FoldFunction should be a function, but instead it is:\n3",
    ],
    [
      'FoldFunction(LAMBDA x, y : x + y, 0, <<1, "a">>)',
      createJavaError(
        "Value tlc2.overrides.Functions.foldFunction(tlc2.value.impl.OpValue,tlc2.value.impl.Value,tlc2.value.impl.Value)",
        createJavaError(
          "IntValue tlc2.module.Integers.Plus(tlc2.value.impl.IntValue,tlc2.value.impl.IntValue)",
          "Cannot cast tlc2.value.impl.StringValue to tlc2.value.impl.IntValue",
        ),
      ),
    ],
    [
      "FoldFunctionOnSet(+, 0, 3, {3, 1})",
      "The third argument of FoldFunctionOnSet should be a function, but instead it is:\n3",
    ],
    [
      "FoldFunctionOnSet(+, 0, <<1>>, 3)",
      "The fourth argument of FoldFunctionOnSet should be a set, but instead it is:\n3",
    ],
    [
      "FoldFunctionOnSet(+, 0, <<1>>, {2})",
      createJavaError(
        "Value tlc2.overrides.Functions.foldFunctionOnSet(tlc2.value.impl.OpValue,tlc2.value.impl.Value,tlc2.value.impl.Value,tlc2.value.impl.Value)",
        "Attempted to access index 2 of tuple\n<<1>>\nwhich is out of bounds.",
      ),
    ],
    [
      "FoldFunctionOnSet(+, 0, <<1>>, Nat)",
      "The fourth argument of FoldFunctionOnSet should be a set, but instead it is:\nNat",
    ],
    [
      'FoldFunctionOnSet(LAMBDA x, y : <<x, y>>, <<>>, [a |-> 1], {"b"})',
      createJavaError(
        "Value tlc2.overrides.Functions.foldFunctionOnSet(tlc2.value.impl.OpValue,tlc2.value.impl.Value,tlc2.value.impl.Value,tlc2.value.impl.Value)",
        "Attempted to access nonexistent field 'b' of record\n[a |-> 1]",
      ),
    ],
    [
      "FoldSeq(+, 0, 3)",
      "The third argument of FoldFunction should be a function, but instead it is:\n3",
    ],
    [
      "FoldLeft(+, 0, 3)",
      "The third argument of FoldLeft should be a sequence, but instead it is:\n3",
    ],
    [
      "FoldRight(+, 3, 0)",
      "The second argument of FoldRight should be a sequence, but instead it is:\n3",
    ],
    [
      "FoldLeftDomain(+, 0, 3)",
      "The third argument of FoldLeftDomain should be a sequence, but instead it is:\n3",
    ],
    [
      "FoldRightDomain(+, 3, 0)",
      "The second argument of FoldRightDomain should be a sequence, but instead it is:\n3",
    ],
    [
      'FoldRight(+, <<1, "a">>, 0)',
      createJavaError(
        "Value tlc2.overrides.SequencesExt.foldRight(tlc2.value.impl.OpValue,tlc2.value.impl.Value,tlc2.value.impl.Value)",
        createJavaError(
          "IntValue tlc2.module.Integers.Plus(tlc2.value.impl.IntValue,tlc2.value.impl.IntValue)",
          "Cannot cast tlc2.value.impl.StringValue to tlc2.value.impl.IntValue",
        ),
      ),
    ],
    [
      "SetToSeq(3)",
      createJavaError(
        "Value tlc2.overrides.SequencesExt.SetToSeq(tlc2.value.impl.Value)",
        'Cannot invoke "tlc2.value.impl.Value.normalize()" because the return value of "tlc2.value.impl.Value.toSetEnum()" is null',
      ),
    ],
    [
      'SetToSeq({1, "a"})',
      createJavaError(
        "Value tlc2.overrides.SequencesExt.SetToSeq(tlc2.value.impl.Value)",
        'Attempted to compare string "a" with non-string:\n1',
      ),
    ],
    [
      "SetToSeq(Nat)",
      createJavaError(
        "Value tlc2.overrides.SequencesExt.SetToSeq(tlc2.value.impl.Value)",
        'Cannot invoke "tlc2.value.impl.Value.normalize()" because the return value of "tlc2.value.impl.Value.toSetEnum()" is null',
      ),
    ],
    ["SetToSeqs(3)", "Applying SetToSeqs to the following value,\nwhich is not a finite set:\n3"],
    [
      'SetToSeqs({1, "a"})',
      createJavaError(
        "Value tlc2.overrides.SequencesExt.SetToSeqs(tlc2.value.impl.Value)",
        'Attempted to compare string "a" with non-string:\n1',
      ),
    ],
    ["Contains(3, 1)", "The argument of Contains should be a sequence, but instead it is:\n3"],
    [
      'Contains(<<1>>, "a")',
      createJavaError(
        "Value tlc2.overrides.SequencesExt.Contains(tlc2.value.impl.Value,tlc2.value.impl.Value)",
        'Attempted to check equality of integer 1 with non-integer:\n"a"',
      ),
    ],
    [
      'Contains(<<"a">>, 1)',
      createJavaError(
        "Value tlc2.overrides.SequencesExt.Contains(tlc2.value.impl.Value,tlc2.value.impl.Value)",
        'Attempted to check equality of string "a" with non-string:\n1',
      ),
    ],
    [
      "LongestCommonPrefix({})",
      "The argument of LongestCommonPrefix should be a non-empty set, but instead it is:\n{}",
    ],
    [
      "LongestCommonPrefix(3)",
      "The argument of LongestCommonPrefix should be a non-empty set, but instead it is:\n3",
    ],
    [
      "LongestCommonPrefix({1, 2})",
      "The argument of LongestCommonPrefix should be a sequence, but instead it is:\n{1, 2}",
    ],
    [
      'LongestCommonPrefix({<<1, "a">>, <<1, 2>>})',
      createJavaError(
        "Value tlc2.overrides.SequencesExt.longestCommonPrefix(tlc2.value.impl.Value)",
        'Attempted to compare integer 2 with non-integer:\n"a"',
      ),
    ],
    [
      'ReplaceFirstSubSeq(1, "b", "abcb")',
      createJavaError(
        "Value tlc2.overrides.SequencesExt.replaceFirstSubSeq(tlc2.tool.impl.Tool,tla2sany.semantic.ExprOrOpArgNode[],tlc2.util.Context,tlc2.tool.TLCState,tlc2.tool.TLCState,int,tlc2.tool.coverage.CostModel)",
        "Evaluating an expression of the form t \\o s when s is not a string:\n1",
      ),
    ],
    [
      'ReplaceAllSubSeqs("x", 1, "abcb")',
      createJavaError(
        "Value tlc2.overrides.SequencesExt.replaceAllSubSeq(tlc2.tool.impl.Tool,tla2sany.semantic.ExprOrOpArgNode[],tlc2.util.Context,tlc2.tool.TLCState,tlc2.tool.TLCState,int,tlc2.tool.coverage.CostModel)",
        'Attempted to check equality of integer 1 with non-integer:\n"abcb"',
      ),
    ],
    [
      "RemoveFirst(3, 1)",
      "The first argument of RemoveFirst should be a sequence, but instead it is:\n3",
    ],
    [
      'RemoveFirst(<<1>>, "a")',
      createJavaError(
        "Value tlc2.overrides.SequencesExt.removeFirst(tlc2.value.impl.Value,tlc2.value.impl.Value)",
        'Attempted to check equality of integer 1 with non-integer:\n"a"',
      ),
    ],
    [
      "RemoveFirstMatch(3, LAMBDA e : e = 1)",
      "The first argument of RemoveFirstMatch should be a sequence, but instead it is:\n3",
    ],
    [
      "RemoveFirstMatch(<<1>>, LAMBDA e : e)",
      "The second argument of RemoveFirstMatch should be a boolean-valued function, but instead it is:\n<Operator LAMBDA>",
    ],
    ["Suffixes(3)", "The argument of Suffixes should be a sequence, but instead it is:\n3"],
    ["AllSubSeqs(3)", "The argument of AllSubSeqs should be a sequence, but instead it is:\n3"],
    [
      'AllSubSeqs(<<1, "a">>)',
      createJavaError(
        "Value tlc2.module.TLC.PrintT(tlc2.value.impl.Value)",
        'Attempted to compare string "a" with non-string:\n1',
      ),
    ],
  ])("reports %s as the Java override does", async (expression, expected) => {
    expect(await printOverridden(MODULES, expression)).toBe(expected);
  });

  it.each([
    [
      '<<FoldSet(LAMBDA a, b : <<a, b>>, <<>>, {3, 1, 2}), FoldSet(LAMBDA a, b : <<a, b>>, <<>>, 1..3), FoldSet(LAMBDA a, b : <<a, b>>, <<>>, {}), FoldSet(LAMBDA a, b : <<a, b>>, <<>>, {"b", "a"}), FoldSet(LAMBDA a, b : <<a, b>>, <<>>, SUBSET {1, 2}), FoldSet(LAMBDA a, b : <<a, b>>, <<>>, {x \\in 1..4 : x # 2}), FoldSet(LAMBDA a, b : <<a, b>>, <<>>, [{1, 2} -> {3, 4}]), FoldSet(LAMBDA a, b : <<a, b>>, <<>>, {1} \\X {2, 3}), FoldSet(LAMBDA a, b : <<a, b>>, <<>>, {2} \\cup {1})>>',
      '<< <<3, <<2, <<1, <<>>>>>>>>,\n   <<3, <<2, <<1, <<>>>>>>>>,\n   <<>>,\n   <<"b", <<"a", <<>>>>>>,\n   <<{1, 2}, <<{2}, <<{1}, <<{}, <<>>>>>>>>>>,\n   <<4, <<3, <<1, <<>>>>>>>>,\n   <<<<4, 4>>, <<<<4, 3>>, <<<<3, 4>>, <<<<3, 3>>, <<>>>>>>>>>>,\n   <<<<1, 3>>, <<<<1, 2>>, <<>>>>>>,\n   <<2, <<1, <<>>>>>> >>',
    ],
    ["<<SumSet({3, 4}), ReduceSet(LAMBDA a, b : <<a, b>>, {2, 1}, 0)>>", "<<7, <<2, <<1, 0>>>>>>"],
    ["FoldSet(LAMBDA a, b : <<a, b>>, <<>>, {TRUE, FALSE})", "<<TRUE, <<FALSE, <<>>>>>>"],
  ])("folds %s in the order of the set's elements", async (expression, expected) => {
    expect(await printOverridden(MODULES, expression)).toBe(expected);
  });

  it.each([
    ["FoldSet(+, 0, 3)", "Cannot cast tlc2.value.impl.IntValue to tlc2.value.impl.Enumerable"],
    [
      "FoldSet(+, 0, <<1, 2>>)",
      "Cannot cast tlc2.value.impl.TupleValue to tlc2.value.impl.Enumerable",
    ],
    ['FoldSet(+, 0, {1, "a"})', 'Attempted to compare string "a" with non-string:\n1'],
    ["FoldSet(+, 0, Nat)", "Cannot cast tlc2.value.impl.UserValue to tlc2.value.impl.Enumerable"],
    [
      'FoldSet(+, 0, "ab")',
      "Cannot cast tlc2.value.impl.StringValue to tlc2.value.impl.Enumerable",
    ],
    [
      "FoldSet(+, 0, {q \\in Nat : q < 3})",
      "Attempted to enumerate { x \\in S : p(x) } when S:\nNat\nis not enumerable",
    ],
  ])("reports FoldSet's failure for %s", async (expression, expected) => {
    expect(await printOverridden(MODULES, expression)).toBe(createJavaError(FOLD_SET, expected));
  });

  it.each([
    [
      "SelectInSeq(<<x, 1>>, LAMBDA e : e = 1) = 2",
      [
        "0 line 7, col 9 to line 7, col 51 of module M: 2:0",
        "1 line 7, col 9 to line 7, col 47 of module M: 1:0",
        "0 line 7, col 56 to line 7, col 61 of module M: 1:0",
      ],
    ],
    [
      "FoldFunction(LAMBDA a, b : a + b, x, [q \\in {x, 2} |-> q]) = 2",
      [
        "0 line 7, col 9 to line 7, col 70 of module M: 2:0",
        "1 line 7, col 9 to line 7, col 66 of module M: 1:0",
        "2 line 7, col 43 to line 7, col 43 of module M: 1:0",
        "2 line 7, col 46 to line 7, col 65 of module M: 1:2",
        "3 line 7, col 64 to line 7, col 64 of module M: 2:0",
        "3 line 7, col 53 to line 7, col 58 of module M: 1:3",
        "4 line 7, col 54 to line 7, col 54 of module M: 1:0",
        "0 line 7, col 75 to line 7, col 80 of module M: 1:0",
      ],
    ],
    [
      "FoldFunctionOnSet(+, x, <<1, 2>>, {x + 1, 2}) = 3",
      [
        "0 line 7, col 9 to line 7, col 57 of module M: 2:0",
        "1 line 7, col 9 to line 7, col 53 of module M: 1:0",
        "2 line 7, col 30 to line 7, col 30 of module M: 1:0",
        "2 line 7, col 33 to line 7, col 40 of module M: 1:0",
        "2 line 7, col 43 to line 7, col 52 of module M: 1:3",
        "3 line 7, col 44 to line 7, col 48 of module M: 1:0",
        "0 line 7, col 62 to line 7, col 67 of module M: 1:0",
      ],
    ],
    [
      "FoldSet(+, x, {x + 1, 2}) = 3",
      [
        "0 line 7, col 9 to line 7, col 37 of module M: 2:0",
        "1 line 7, col 9 to line 7, col 33 of module M: 1:0",
        "2 line 7, col 20 to line 7, col 20 of module M: 1:0",
        "2 line 7, col 23 to line 7, col 32 of module M: 1:3",
        "3 line 7, col 24 to line 7, col 28 of module M: 1:0",
        "0 line 7, col 42 to line 7, col 47 of module M: 1:0",
      ],
    ],
    [
      "FoldSet(LAMBDA a, b : a + b, x, {q \\in {1, 2, 3} : q > x + 1}) = 5",
      [
        "0 line 7, col 9 to line 7, col 74 of module M: 2:0",
        "1 line 7, col 9 to line 7, col 70 of module M: 1:0",
        "2 line 7, col 38 to line 7, col 38 of module M: 1:0",
        "2 line 7, col 41 to line 7, col 69 of module M: 1:3",
        "3 line 7, col 60 to line 7, col 68 of module M: 3:0",
        "3 line 7, col 48 to line 7, col 56 of module M: 1:4",
        "0 line 7, col 79 to line 7, col 84 of module M: 1:0",
      ],
    ],
    [
      "FoldSet(+, x, 1..(x + 2)) = 3",
      [
        "0 line 7, col 9 to line 7, col 37 of module M: 2:0",
        "1 line 7, col 9 to line 7, col 33 of module M: 1:0",
        "0 line 7, col 42 to line 7, col 47 of module M: 1:0",
      ],
    ],
    [
      "FoldSet(+, x, {1, 2} \\cup {x}) = 3",
      [
        "0 line 7, col 9 to line 7, col 42 of module M: 2:0",
        "1 line 7, col 9 to line 7, col 38 of module M: 1:0",
        "2 line 7, col 20 to line 7, col 20 of module M: 1:0",
        "2 line 7, col 23 to line 7, col 37 of module M: 1:0",
        "3 line 7, col 23 to line 7, col 28 of module M: 1:0",
        "3 line 7, col 35 to line 7, col 37 of module M: 1:2",
        "4 line 7, col 36 to line 7, col 36 of module M: 1:0",
        "0 line 7, col 47 to line 7, col 52 of module M: 1:0",
      ],
    ],
    [
      "FoldFunctionOnSet(+, x, <<1, 2, 3>>, {q \\in {1, 2, 3} : q > x + 1}) = 5",
      [
        "0 line 7, col 9 to line 7, col 79 of module M: 2:0",
        "1 line 7, col 9 to line 7, col 75 of module M: 1:0",
        "2 line 7, col 30 to line 7, col 30 of module M: 1:0",
        "2 line 7, col 33 to line 7, col 43 of module M: 1:0",
        "2 line 7, col 46 to line 7, col 74 of module M: 1:3",
        "3 line 7, col 65 to line 7, col 73 of module M: 3:0",
        "3 line 7, col 53 to line 7, col 61 of module M: 1:4",
        "0 line 7, col 84 to line 7, col 89 of module M: 1:0",
      ],
    ],
    [
      "FoldSet(LAMBDA a, b : b + 1, x, {q \\in SUBSET (x..1) : q # {7}} \\cap SUBSET (0..2)) = 4",
      [
        "0 line 7, col 9 to line 7, col 95 of module M: 2:0",
        "1 line 7, col 9 to line 7, col 91 of module M: 1:0",
        "2 line 7, col 38 to line 7, col 38 of module M: 1:0",
        "2 line 7, col 41 to line 7, col 90 of module M: 1:0",
        "3 line 7, col 41 to line 7, col 71 of module M: 1:4",
        "4 line 7, col 64 to line 7, col 70 of module M: 4:0",
        "4 line 7, col 48 to line 7, col 60 of module M: 1:8",
        "5 line 7, col 56 to line 7, col 59 of module M: 1:0",
        "3 line 7, col 78 to line 7, col 90 of module M: 1:0",
        "0 line 7, col 100 to line 7, col 105 of module M: 1:0",
      ],
    ],
    [
      "FoldSet(LAMBDA a, b : b + 1, x, SUBSET UNION {q \\in SUBSET (x..1) : q # {7}}) = 4",
      [
        "0 line 7, col 9 to line 7, col 89 of module M: 2:0",
        "1 line 7, col 9 to line 7, col 85 of module M: 1:0",
        "2 line 7, col 38 to line 7, col 38 of module M: 1:0",
        "2 line 7, col 41 to line 7, col 84 of module M: 1:0",
        "3 line 7, col 48 to line 7, col 84 of module M: 1:0",
        "4 line 7, col 54 to line 7, col 84 of module M: 1:15",
        "5 line 7, col 77 to line 7, col 83 of module M: 4:0",
        "5 line 7, col 61 to line 7, col 73 of module M: 1:8",
        "6 line 7, col 69 to line 7, col 72 of module M: 1:0",
        "0 line 7, col 94 to line 7, col 99 of module M: 1:0",
      ],
    ],
    [
      "FoldFunctionOnSet(LAMBDA a, b : b + 1, x, [q \\in SUBSET (x..1) |-> x], SUBSET (x..1)) = 4",
      [
        "0 line 7, col 9 to line 7, col 97 of module M: 2:0",
        "1 line 7, col 9 to line 7, col 93 of module M: 1:0",
        "2 line 7, col 48 to line 7, col 48 of module M: 1:0",
        "2 line 7, col 51 to line 7, col 77 of module M: 1:0",
        "3 line 7, col 76 to line 7, col 76 of module M: 4:0",
        "3 line 7, col 58 to line 7, col 70 of module M: 1:0",
        "2 line 7, col 80 to line 7, col 92 of module M: 1:8",
        "3 line 7, col 88 to line 7, col 91 of module M: 1:0",
        "0 line 7, col 102 to line 7, col 107 of module M: 1:0",
      ],
    ],
    [
      "FoldFunction(LAMBDA a, b : b + 1, x, [q \\in SUBSET (x..1) |-> x]) = 4",
      [
        "0 line 7, col 9 to line 7, col 77 of module M: 2:0",
        "1 line 7, col 9 to line 7, col 73 of module M: 1:0",
        "2 line 7, col 43 to line 7, col 43 of module M: 1:0",
        "2 line 7, col 46 to line 7, col 72 of module M: 1:0",
        "3 line 7, col 71 to line 7, col 71 of module M: 4:0",
        "3 line 7, col 53 to line 7, col 65 of module M: 1:8",
        "4 line 7, col 61 to line 7, col 64 of module M: 1:0",
        "0 line 7, col 82 to line 7, col 87 of module M: 1:0",
      ],
    ],
  ])("covers %s without the operator's definition", async (expression, expected) => {
    expect(await getNextCoverage(MODULES, expression)).toEqual(expected);
  });

  it.each([
    [
      "ReplaceFirstSubSeq(<<9>>, <<x>>, <<x, 2>>) = <<9, 2>>",
      [
        "0 line 7, col 9 to line 7, col 61 of module M: 2:0",
        "1 line 7, col 9 to line 7, col 50 of module M: 1:0",
        "2 line 505, col 3 to line 507, col 8 of module SequencesExt: 1:0",
        "3 line 505, col 6 to line 505, col 21 of module SequencesExt: 1:0",
        "4 line 505, col 6 to line 505, col 6 of module SequencesExt: 1:0",
        "4 line 505, col 12 to line 505, col 21 of module SequencesExt: 1:0",
        "5 line 462, col 3 to line 462, col 44 of module SequencesExt: 1:0",
        "6 line 462, col 5 to line 462, col 21 of module SequencesExt: 9:0",
        "6 line 462, col 34 to line 462, col 42 of module SequencesExt: 1:0",
        "5 line 505, col 20 to line 505, col 20 of module SequencesExt: 1:0",
        "3 line 506, col 8 to line 506, col 55 of module SequencesExt: 1:0",
        "4 line 497, col 17 to line 497, col 35 of module SequencesExt: 1:0",
        "4 line 498, col 17 to line 498, col 45 of module SequencesExt: 1:0",
        "4 line 499, col 6 to line 499, col 26 of module SequencesExt: 1:0",
        "4 line 506, col 24 to line 506, col 45 of module SequencesExt: 1:0",
        "5 line 487, col 15 to line 489, col 70 of module SequencesExt: 1:0",
        "6 line 488, col 17 to line 489, col 70 of module SequencesExt: 2:0",
        "7 line 488, col 20 to line 488, col 49 of module SequencesExt: 2:0",
        "8 line 488, col 20 to line 488, col 20 of module SequencesExt: 2:0",
        "8 line 488, col 26 to line 488, col 49 of module SequencesExt: 2:0",
        "9 line 462, col 3 to line 462, col 44 of module SequencesExt: 2:0",
        "10 line 462, col 5 to line 462, col 21 of module SequencesExt: 5:0",
        "10 line 462, col 34 to line 462, col 42 of module SequencesExt: 2:0",
        "9 line 488, col 34 to line 488, col 48 of module SequencesExt: 2:0",
        "7 line 489, col 20 to line 489, col 70 of module SequencesExt: 1:0",
        "6 line 487, col 28 to line 487, col 36 of module SequencesExt: 1:0",
        "5 line 490, col 6 to line 490, col 24 of module SequencesExt: 1:0",
        "5 line 506, col 41 to line 506, col 41 of module SequencesExt: 1:0",
        "5 line 506, col 44 to line 506, col 44 of module SequencesExt: 1:0",
        "4 line 506, col 48 to line 506, col 48 of module SequencesExt: 1:0",
        "4 line 506, col 51 to line 506, col 51 of module SequencesExt: 1:0",
        "4 line 506, col 54 to line 506, col 54 of module SequencesExt: 1:0",
        "2 line 7, col 28 to line 7, col 32 of module M: 2:0",
        "2 line 7, col 35 to line 7, col 39 of module M: 2:0",
        "2 line 7, col 42 to line 7, col 49 of module M: 2:0",
        "1 line 7, col 54 to line 7, col 61 of module M: 1:0",
        "0 line 7, col 66 to line 7, col 71 of module M: 1:0",
      ],
    ],
  ])("covers the definition %s falls back to", async (expression, expected) => {
    expect(await getNextCoverage(MODULES, expression)).toEqual(expected);
  });
});

describe("check names the Java class of CommunityModules in a Json error when its jar is on the class path, as TLC does", () => {
  it.each([
    [["Json"], "overrides"],
    [[], "module"],
  ])("with the overrides %j", async (overriddenModules, javaPackage) => {
    const result = await check({
      source: "---- MODULE M ----\nEXTENDS Json\nASSUME ToJsonArray(1) = TRUE\n====",
      config: "",
      overriddenModules: new Set(overriddenModules),
    });
    expect(result.violation?.message).toContain(
      `StringValue tlc2.${javaPackage}.Json.toJsonArray(tlc2.value.IValue) throws java.io.IOException,`,
    );
  });

  it.each(["4294967297", "1.5"])(
    "reports the JSON number %s, which CommunityModules' class reads as 1",
    async (number) => {
      const result = await check({
        source:
          '---- MODULE M ----\nEXTENDS Json\nASSUME JsonDeserialize("numbers.json") = <<1>>\n====',
        config: "",
        overriddenModules: new Set(["Json"]),
        readFile: () => new TextEncoder().encode(`[${number}]`),
      });
      expect(result.violation?.message).toContain(
        `Cannot convert value: expected a 32-bit integer JSON number, but found ${number}`,
      );
    },
  );
});
