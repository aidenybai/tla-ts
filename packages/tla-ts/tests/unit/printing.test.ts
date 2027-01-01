import { Session } from "node:inspector/promises";
import { describe, expect, it } from "vite-plus/test";
import { check, formatValue } from "../../src";
import { prettyPrint } from "../../src/pretty-print";
import type { TlcVersion } from "../../src/tlc/version";

const checkPrinting = async (body: string, config = "", coverage?: number) => {
  const printed: string[] = [];
  const result = await check({
    source: `---- MODULE M ----\nEXTENDS Integers, TLC\n${body}\n====`,
    config,
    coverage,
    onPrint: (text) => printed.push(text),
  });
  return { result, printed };
};

const checkWithObservedFilter = async (expression: string) => {
  const lines: string[] = [];
  const result = await check({
    source: `---- MODULE M ----\nEXTENDS Naturals, Sequences, TLC\nG == {s \\in SUBSET {1} : PrintT(s)}\nASSUME ${expression}\n====`,
    config: "",
    onPrint: (text) => lines.push(text),
  });
  return [lines, result.violation?.message];
};

describe("printing matches TLC", () => {
  it.each([
    ["3..1", "{}"],
    ['"𝒜" :> 1', '("𝒜" :> 1)'],
    ['"é" :> 1', "[é |-> 1]"],
    ["<<3..1>>", "<<{}>>"],
    ["SUBSET {1}", "{{}, {1}}"],
    ["SUBSET (1..7)", "SUBSET (1..7)"],
    ["SUBSET SUBSET (1..3)", "SUBSET {{}, {1}, {2}, {3}, {1, 2}, {1, 3}, {2, 3}, {1, 2, 3}}"],
    ["SUBSET (3..1)", "{{}}"],
    ["[{1} -> {2, 3}]", "{<<2>>, <<3>>}"],
    ["[1..2 -> 1..45]", "[1..2 -> 1..45]"],
    ["[{} -> {1}]", "{<<>>}"],
    ["[a : {1, 2}]", "{[a |-> 1], [a |-> 2]}"],
    ["[a : 1..2000]", "[a: 1..2000]"],
    ["{1} \\X {2, 3}", "{<<1, 2>>, <<1, 3>>}"],
    ["(1..40) \\X (1..50)", "(1..40 \\X 1..50)"],
    ["{} \\X Nat", "{}"],
    ["<<SUBSET (1..7)>>", "<<SUBSET (1..7)>>"],
    ["{} \\cup (0..0)", "0..0"],
    ["(0..1) \\cup {}", "{0, 1}"],
    ["DOMAIN [i \\in 0..1 |-> 0]", "0..1"],
    ["DOMAIN [[i \\in 0..1 |-> 0] EXCEPT ![0] = 1]", "0..1"],
    ["{DOMAIN f : f \\in [0..1 -> {0, 1}]}", "{0..1}"],
    ["DOMAIN RandomElement([1..2 -> {0}])", "{1, 2}"],
  ])("prints %s as %s", async (expression, text) => {
    expect((await checkPrinting(`ASSUME PrintT(${expression})`)).printed).toEqual([text]);
  });

  it.each([
    ["SUBSET {1}", '"{{}, {1}}"'],
    ["[{1} -> {2, 3}]", '"{<<2>>, <<3>>}"'],
    ["3..1", '"{}"'],
    ["SUBSET (1..7)", '"SUBSET (1..7)"'],
  ])("converts %s to the string %s", async (expression, text) => {
    expect((await checkPrinting(`ASSUME PrintT(ToString(${expression}))`)).printed).toEqual([text]);
  });

  it.each([
    ["{1} \\cup [{1} -> {2}]", "({1}) \\cup ([{1} -> {2}])", "master"],
    ["{1} \\cup ({1} \\X {2})", "({1}) \\cup (({1} \\X {2}))", "master"],
    ["{1} \\cup ({2} \\cup SUBSET {1})", "({1}) \\cup (({2}) \\cup (SUBSET {1}))", "master"],
    ["[{1} -> {2}] \\cup Nat", "([{1} -> {2}]) \\cup Nat", "master"],
    ["{1} \\cup Seq({1})", "({1}) \\cup Seq({1})", "master"],
    ["SUBSET ({1} \\cup [{1} -> {2}])", "SUBSET (({1}) \\cup ([{1} -> {2}]))", "master"],
    ["SUBSET ((SUBSET {1}) \\ {{}})", "SUBSET ((SUBSET {1}) \\ ({{}}))", "master"],
    ["{1} \\cup ({2} \\cup SUBSET {1})", "{1} \\cup {2} \\cup SUBSET {1}", "1.7.4"],
    // Deviation from TLC 1.7.4, which prints SUBSET {1} \cup [{1} -> {2}].
    ["SUBSET ({1} \\cup [{1} -> {2}])", "SUBSET ({1} \\cup [{1} -> {2}])", "1.7.4"],
  ] satisfies [string, string, TlcVersion][])(
    "prints %s with -terse as %s on TLC %s",
    async (expression, text, version) => {
      const printed: string[] = [];
      await check({
        source: `---- MODULE M ----\nEXTENDS Naturals, Sequences, TLC\nASSUME PrintT(${expression})\n====`,
        config: "",
        isLazyValueExpanded: false,
        version,
        onPrint: (line) => printed.push(line),
      });
      expect(printed).toEqual([text]);
    },
  );

  it.each([
    [
      "F /= 4",
      "Attempted to check equality of the function (<<0, 0>> :> 0 @@ <<0, 1>> :> 0 @@ <<1, 0>> :> 1 @@ <<1, 1>> :> 1) with the value:\n4",
    ],
    [
      "{4, F} /= {}",
      "Attempted to compare the function (<<0, 0>> :> 0 @@ <<0, 1>> :> 0 @@ <<1, 0>> :> 1 @@ <<1, 1>> :> 1) with the value:\n4",
    ],
    [
      "{F, 4} /= {}",
      "Attempted to compare integer 4 with non-integer:\n[<<x, y>> \\in (0..1 \\X 0..1) |-> <expression line 4, col 37 to line 4, col 41 of module M>]",
    ],
  ])(
    "prints the function in the failed comparison of %s with -terse as TLC does",
    async (invariant, message) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE n\nF[<<x, y>> \\in (0..1) \\X (0..1)] == x + n\nInit == n = 0\nNext == n' = n\nInv == ${invariant}\n====`,
        config: "INIT Init\nNEXT Next\nINVARIANT Inv",
        isLazyValueExpanded: false,
      });
      expect(result.failure?.message).toBe(message);
    },
  );

  it.each(["PrintT(SUBSET Nat)", "Print([Nat -> {1}], TRUE)", 'ToString(Nat \\X {1}) = ""'])(
    "fails to print a set that it can't enumerate in %s",
    async (expression) => {
      expect((await checkPrinting(`ASSUME ${expression}`)).result.status).toBe(
        "assumption-violation",
      );
    },
  );

  it.each([
    ["SUBSET {1}", "{{}, {1}}"],
    ["SUBSET (1..7)", "SUBSET (1..7)"],
    ["[1..2 -> 1..45]", "[1..2 -> 1..45]"],
    ["2..1", "{}"],
  ])("prints %s in a trace as %s", async (expression, text) => {
    const result = (
      await checkPrinting(
        `VARIABLE b\nInit == b = ${expression}\nNext == UNCHANGED b\nInv == b # b`,
        "INIT Init\nNEXT Next\nINVARIANT Inv",
      )
    ).result;
    expect(result.status).toBe("invariant-violation");
    expect(formatValue(result.violation?.trace[0].state.b ?? false)).toBe(text);
  });

  it("evaluates a body that prints at each application of a function over a domain TLC can't reduce, as TLC's FcnLambdaValue does", async () => {
    expect(
      (
        await checkPrinting(
          'VARIABLE x\nF == [s \\in SUBSET {1} |-> PrintT(<<"g", s>>)]\nInit == x = 0\nNext == x = 0 /\\ x\' = 1 /\\ PrintT(DOMAIN F) /\\ PrintT(F[{1}] /\\ F[{1}]) /\\ LET G == [s \\in SUBSET {x} |-> PrintT(<<"l", s>>)] IN PrintT(G[{}] /\\ G[{}])',
          "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
        )
      ).printed,
    ).toEqual([
      "{{}, {1}}",
      '<<"g", {1}>>',
      '<<"g", {1}>>',
      "TRUE",
      '<<"l", {}>>',
      '<<"l", {}>>',
      "TRUE",
    ]);
  });

  it.each([
    [
      "(Print(0, [x \\in {0, 2} |-> -x]))[6] = 0",
      "In applying the function\n(0 :> 0 @@ 2 :> -2),\nthe first argument is:\n6\nwhich is not in its domain.\n",
    ],
    [
      "LET f == [x \\in {0, 2} |-> -x] IN PrintT({f}) /\\ f[6] = 0",
      "Attempted to apply function:\n(0 :> 0 @@ 2 :> -2)\nto argument 6, which is not in the domain of the function.",
    ],
  ])("prints a copy of a lazy function, but not of a set, in %s", async (expression, message) => {
    expect((await checkPrinting(`ASSUME ${expression}`)).result.violation?.message).toBe(message);
  });

  it.each([
    [
      "LET F == [n \\in UNION {1..1, {3}} |-> Print(n, n)] IN PrintT(<<F, F>>)",
      ["1  1", "3  3", "1  1", "3  3", "<<(1 :> 1 @@ 3 :> 3), (1 :> 1 @@ 3 :> 3)>>"],
    ],
    [
      "LET F == [n \\in UNION {1..1, {2}} |-> Print(n, n)] IN PrintT(<<F, F>>)",
      ["1  1", "2  2", "1  1", "2  2", "<<<<1, 2>>, <<1, 2>>>>"],
    ],
    [
      "LET F == [n \\in UNION {1..1, {3}} |-> Print(n, n)] IN PrintT([a |-> F, b |-> F])",
      ["1  1", "3  3", "1  1", "3  3", "[a |-> (1 :> 1 @@ 3 :> 3), b |-> (1 :> 1 @@ 3 :> 3)]"],
    ],
    [
      "LET F == [n \\in UNION {1..1, {3}} |-> Print(n, n)] IN PrintT(<<[a |-> {F}], F>>)",
      ["1  1", "3  3", "1  1", "3  3", "<<[a |-> {(1 :> 1 @@ 3 :> 3)}], (1 :> 1 @@ 3 :> 3)>>"],
    ],
    [
      "LET F == [n \\in UNION {1..1, {3}} |-> Print(n, n)] IN PrintT({[a |-> F, b |-> F]})",
      ["1  1", "3  3", "{[a |-> (1 :> 1 @@ 3 :> 3), b |-> (1 :> 1 @@ 3 :> 3)]}"],
    ],
    [
      "LET F == [n \\in UNION {1..1, {3}} |-> Print(n, n)] IN Print(F, F) = F",
      ["1  1", "3  3", "1  1", "3  3", "(1 :> 1 @@ 3 :> 3)  (1 :> 1 @@ 3 :> 3)", "1  1", "3  3"],
    ],
  ])(
    "converts each copy of a lazy function it prints on its own, as TLC's deepCopy does, in %s",
    async (expression, printed) => {
      expect((await checkPrinting(`ASSUME ${expression}`)).printed).toEqual(printed);
    },
  );

  it("evaluates each written domain once and enumerates it independently for each name", async () => {
    const outcome = await checkPrinting(
      'ASSUME \\A i,j \\in Print("D", 1..2), k \\in Print("D", 1..2) : PrintT(<<i,j,k>>)',
    );
    expect(outcome.printed).toEqual([
      '"D"  1..2',
      '"D"  1..2',
      "<<1, 1, 1>>",
      "<<2, 1, 1>>",
      "<<1, 2, 1>>",
      "<<2, 2, 1>>",
      "<<1, 1, 2>>",
      "<<2, 1, 2>>",
      "<<1, 2, 2>>",
      "<<2, 2, 2>>",
    ]);
  });

  it("evaluates each bound set of a function constructor once", async () => {
    expect(
      (await checkPrinting("ASSUME PrintT([m \\in {}, n \\in Print(SUBSET {1, 2}, {1}) |-> 0])"))
        .printed,
    ).toEqual(["{{}, {1}, {2}, {1, 2}}  {1}", "<<>>"]);
  });

  it.each([
    [
      "[{1} -> {s \\in SUBSET (1..3) : PrintT(s) /\\ s = {1, 2}}] = [{2} -> {}]",
      ["{}", "{1}", "{2}", "{3}", "{1, 2}", "FALSE"],
    ],
    [
      "[a : {s \\in SUBSET (1..3) : PrintT(s) /\\ s = {2}}] = [a : {}]",
      ["{}", "{1}", "{2}", "FALSE"],
    ],
    ["{s \\in SUBSET (1..2) : PrintT(s)} \\X {} = {}", ["{}", "TRUE"]],
  ])(
    "streams a set filter to its first element, as TLC's Value#isEmpty does, in %s",
    async (expression, printed) => {
      expect((await checkPrinting(`ASSUME PrintT(${expression})`)).printed).toEqual(printed);
    },
  );

  it("tests each element of a filter's base as it streams the base, as TLC's SetPredValue enumerator does", async () => {
    expect(
      (
        await checkPrinting(
          'ASSUME PrintT({x \\in {y \\in SUBSET {1, 2} : PrintT(<<"in", y>>)} : PrintT(<<"out", x>>)})',
        )
      ).printed,
    ).toEqual([
      '<<"in", {}>>',
      '<<"out", {}>>',
      '<<"in", {1}>>',
      '<<"out", {1}>>',
      '<<"in", {2}>>',
      '<<"out", {2}>>',
      '<<"in", {1, 2}>>',
      '<<"out", {1, 2}>>',
      "{{}, {1}, {2}, {1, 2}}",
    ]);
  });

  it.each([
    ["\\cap", "FALSE"],
    ["\\", "TRUE"],
  ])(
    "tests each element of S %s T in T as it streams S, as TLC's enumerator does",
    async (operator, isEmpty) => {
      expect(
        (
          await checkPrinting(
            `ASSUME PrintT(({s \\in SUBSET {1, 2} : PrintT(<<"f", s>>)} ${operator} {s \\in SUBSET {1, 2} : PrintT(<<"g", s>>)}) = {})`,
          )
        ).printed,
      ).toEqual([
        '<<"f", {}>>',
        '<<"g", {}>>',
        '<<"f", {1}>>',
        '<<"g", {1}>>',
        '<<"f", {2}>>',
        '<<"g", {2}>>',
        '<<"f", {1, 2}>>',
        '<<"g", {1, 2}>>',
        isEmpty,
      ]);
    },
  );

  it.each([
    [
      "{s \\in SUBSET {1, 2} : PrintT(s)} = 1",
      ["{}", "{1}", "{2}", "{1, 2}"],
      "Attempted to check equality of the set {{}, {1}, {2}, {1, 2}} with the value:\n1",
      undefined,
    ],
    [
      "SUBSET {s \\in SUBSET {1, 2} : PrintT(s) /\\ s # 1} = SUBSET {}",
      ["{}"],
      "Attempted to check equality of the set {} with the value:\n1",
      undefined,
    ],
    [
      "{s \\in SUBSET {1, 2} : PrintT(s) /\\ s # 1} = {}",
      ["{}"],
      "Attempted to check equality of the set {} with the value:\n1",
      undefined,
    ],
    [
      '{1, "a"} = {s \\in SUBSET {1} : PrintT(s)}',
      ["{}", "{1}"],
      'Attempted to compare string "a" with non-string:\n1',
      undefined,
    ],
    [
      "{1} = {s \\in SUBSET {1, 2} : PrintT(s) /\\ s # 1}",
      ["{}"],
      "Attempted to check equality of the set {} with the value:\n1",
      undefined,
    ],
    [
      "<<1>> = {s \\in SUBSET {1} : PrintT(s)}",
      ["{}", "{1}"],
      "Attempted to check equality of the function <<1>> with the value:\n{{}, {1}}",
      undefined,
    ],
    [
      '{1} = {"a"}',
      [],
      'Attempted to check equality of integer 1 with non-integer:\n"a"',
      undefined,
    ],
    [
      "{s \\in SUBSET {1} : PrintT(s)} = {1, 2}",
      ["{}", "{1}"],
      "Attempted to check equality of the set {} with the value:\n1",
      undefined,
    ],
    [
      "Nat = {{s \\in SUBSET {1, 2} : PrintT(s) /\\ s # 1}}",
      ["{}"],
      "Attempted to compare overridden value Nat with non-overridden value:\n{{s \\in {{}, {1}, {2}, {1, 2}} : <expression line 3, col 38 to line 3, col 55 of module M> }}",
      undefined,
    ],
    [
      "Nat = <<{s \\in SUBSET {1, 2} : PrintT(s) /\\ s # 1}>>",
      ["{}"],
      "Attempted to compare overridden value Nat with non-overridden value:\n<<{s \\in {{}, {1}, {2}, {1, 2}} : <expression line 3, col 39 to line 3, col 56 of module M> }>>",
      undefined,
    ],
    [
      "((SUBSET (1..5)) \\ {s \\in SUBSET (1..5) : Cardinality(s) <= 1 /\\ PrintT(s)}) = {}",
      ["{}", "{1}", "{2}", "{3}", "{4}", "{5}"],
      "Attempted to construct a set with too many elements (>10).",
      10,
    ],
  ])(
    "runs the predicates of %s as TLC's equals does before it fails",
    async (expression, printed, message, maxSetSize) => {
      const lines: string[] = [];
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals, FiniteSets, TLC\nASSUME ${expression}\n====`,
        config: "",
        maxSetSize,
        onPrint: (text) => lines.push(text),
      });
      expect([lines, result.violation?.message]).toEqual([printed, message]);
    },
  );

  it.each([
    [
      "Len(G \\cup Nat) = 1",
      ["{}", "{1}", "{}", "{1}"],
      "The argument of Len should be a sequence, but instead it is:\n({{}, {1}}) \\cup Nat",
    ],
    [
      "Len({t \\in G \\cup Nat : TRUE}) = 1",
      ["{}", "{1}", "{}", "{1}", "{}", "{1}"],
      "The argument of Len should be a sequence, but instead it is:\n{t \\in ({{}, {1}}) \\cup Nat : <expression line 4, col 32 to line 4, col 35 of module M> }",
    ],
    [
      "Len([a : G \\cup Nat]) = 1",
      ["{}", "{1}", "{}", "{1}", "{}", "{1}"],
      "The argument of Len should be a sequence, but instead it is:\n[a: ({{}, {1}}) \\cup Nat]",
    ],
    [
      "Len(SUBSET (G \\cup Nat)) = 1",
      ["{}", "{1}", "{}", "{1}", "{}", "{1}"],
      "The argument of Len should be a sequence, but instead it is:\nSUBSET (({{}, {1}}) \\cup Nat)",
    ],
    [
      "Len([G -> Nat]) = 1",
      ["{}", "{}", "{1}"],
      "The argument of Len should be a sequence, but instead it is:\n[{{}, {1}} -> Nat]",
    ],
    [
      "<<[y \\in {1} |-> Len(G \\cup Nat)]>> = <<[y \\in {1} |-> 1]>>",
      ["{}", "{1}", "{}", "{1}"],
      "The argument of Len should be a sequence, but instead it is:\n({{}, {1}}) \\cup Nat",
    ],
    [
      "<<[y \\in {1} |-> <<G \\cup Nat>> \\in 1]>> = <<[y \\in {1} |-> TRUE]>>",
      ["{}", "{1}", "{}", "{1}"],
      "Attempted to check if the value:\n<<({{}, {1}}) \\cup Nat>>\nis an element of the integer 1",
    ],
  ])(
    "runs a filter's predicate as TLC tries to enumerate a set it formats in %s",
    async (expression, printed, message) => {
      expect(await checkWithObservedFilter(expression)).toEqual([printed, message]);
    },
  );

  it.each([
    [
      "<<G \\cap Nat>> = <<{1}>>",
      ["{}"],
      "Attempted to check if the value:\n{}\nis an element of Nat.",
    ],
    [
      "<<[G -> Nat]>> = <<{}>>",
      ["{}", "{}", "{1}"],
      "Attempted to enumerate a set of the form [D -> R],but the range R:\nNat\ncannot be enumerated.",
    ],
    [
      "<<G \\X Nat>> = <<{}>>",
      ["{}", "{}"],
      "Attempted to enumerate a set of the form s1 \\X s2 ... \\X sn,\nbut can't enumerate s1:\nNat",
    ],
    [
      "<<[a : G, b : Nat]>> = <<{}>>",
      ["{}", "{}"],
      "Attempted to enumerate a set of the form [l1 : v1, ..., ln : vn],\nbut can't enumerate the value of the `b' field:\nNat",
    ],
    [
      "{1, 2} = (G \\X {2})",
      ["{}", "{}", "{1}"],
      "Attempted to check equality of integer 1 with non-integer:\n<<{}, 2>>",
    ],
    [
      "<<G \\cup {7}>> = <<{1}>>",
      ["{}", "{1}"],
      "Attempted to compare the set {} with the value:\n7",
    ],
    [
      "LET f[n \\in {1}] == IF n = 0 THEN f[n] ELSE <<G \\cap Nat>> = <<{1}>> IN <<f>> = <<[n \\in {1} |-> FALSE]>>",
      ["{}"],
      "Attempted to check if the value:\n{}\nis an element of Nat.",
    ],
  ])(
    "runs a filter's predicate as TLC does when %s fails",
    async (expression, printed, message) => {
      expect(await checkWithObservedFilter(expression)).toEqual([printed, message]);
    },
  );

  it.each([
    [
      "LET f[n \\in {1}] == IF n = 0 THEN f[n] ELSE PrintT(n) /\\ G = {{}, {1}} IN <<f>> = <<[n \\in {1} |-> TRUE]>>",
      ["1", "{}", "{1}"],
      undefined,
    ],
    [
      "LET f[n \\in {1}] == IF n = 0 THEN f[n] ELSE PrintT(n) /\\ {} \\in G IN <<f>> = <<[n \\in {1} |-> TRUE]>>",
      ["1", "{}"],
      undefined,
    ],
    [
      "LET f[n \\in {1, 2}] == IF n = 0 THEN f[n] ELSE PrintT(n) /\\ (n = 2 => G = {{}, {1}}) IN <<f>> = <<[n \\in {1, 2} |-> TRUE]>>",
      ["1", "2", "{}", "{1}"],
      undefined,
    ],
    [
      "LET f[n \\in {1}] == IF n = 0 THEN f[n] ELSE PrintT(n) /\\ G \\subseteq {{}, {1}} IN f = [n \\in {1} |-> TRUE]",
      ["1", "{}", "{1}"],
      undefined,
    ],
    [
      "LET f[n \\in {1}] == IF n = 0 THEN f[n] ELSE PrintT(n) /\\ <<G>> = <<{{}, {1}}>> IN <<f, 1>> = <<[n \\in {1} |-> TRUE], {}>>",
      ["1", "{}", "{1}"],
      "Attempted to check equality of integer 1 with non-integer:\n{}",
    ],
  ])(
    "runs a lazy function's body once as TLC does when it reaches a filter in %s",
    async (expression, printed, message) => {
      expect(await checkWithObservedFilter(expression)).toEqual([printed, message]);
    },
  );

  it.each([
    ["F \\in {{<<0, 1>>, <<1, 1>>}}", ["<<0, 1>>", "<<1, 1>>", "<<0, 1>>"]],
    [
      "F \\in {{}, {<<0, 1>>}, {<<0, 1>>, <<1, 1>>}}",
      ["<<0, 1>>", "<<1, 1>>", "<<0, 1>>", "<<1, 1>>", "<<0, 1>>", "<<1, 1>>", "<<0, 1>>"],
    ],
    ["F \\notin {{}}", ["<<0, 1>>", "<<1, 1>>", "<<0, 1>>"]],
    ["LET L == {{}, {<<0, 1>>, <<1, 1>>}} IN L = L /\\ F \\in L", ["<<0, 1>>", "<<1, 1>>"]],
  ])(
    "keeps the set a filter converts to in %s only where TLC's ValueVec#search makes the filter the receiver",
    async (membership, printed) => {
      const lines: string[] = [];
      await check({
        source: `---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLE x\nInit == x = 0\nNext == x' = 0 /\\ LET F == {u \\in (0..1) \\X {1} : PrintT(u)} IN ${membership} /\\ <<0, 1>> \\in F\n====`,
        config: "INIT Init\nNEXT Next",
        onPrint: (text) => lines.push(text),
      });
      expect(lines).toEqual(printed);
    },
  );

  it("finds Nat unequal to a typed model value, as TLC's UserValue#compareTo does", async () => {
    const printed: string[] = [];
    await check({
      source: "---- MODULE M ----\nEXTENDS Naturals, TLC\nCONSTANT C\nASSUME PrintT(Nat = C)\n====",
      config: "CONSTANT C = a_b",
      onPrint: (text) => printed.push(text),
    });
    expect(printed).toEqual(["FALSE"]);
  });

  it("fails S \\cup T at the element past the bound as it streams T, as TLC's ValueVec does", async () => {
    const lines: string[] = [];
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Naturals, TLC\nASSUME ((SUBSET (1..5)) \\cup {s \\in SUBSET (1..2) : PrintT(s)}) = {}\n====",
      config: "",
      maxSetSize: 33,
      onPrint: (text) => lines.push(text),
    });
    expect([lines, result.violation?.message]).toEqual([
      ["{}", "{1}"],
      "Attempted to construct a set with too many elements (>33).",
    ]);
  });

  it("streams SUBSET S into a filter without sizing SUBSET S, as TLC's SubsetValue#elements does", async () => {
    expect(
      (await checkPrinting("ASSUME PrintT([{1} -> {s \\in SUBSET (1..40) : TRUE}] = [{2} -> {}])"))
        .printed,
    ).toEqual(["FALSE"]);
  });

  it("expands small sets in error messages", async () => {
    expect((await checkPrinting("ASSUME 1 \\in SUBSET {1}")).result.violation?.message).toContain(
      "{{}, {1}}",
    );
  });

  it("orders a record's fields before PrintT fails to compare it", async () => {
    const result = (await checkPrinting("F(s) == s\nASSUME PrintT({[a |-> 1, s |-> 2], 3})"))
      .result;
    expect(result.violation?.message).toBe(
      "Attempted to apply the operator overridden by the Java method\npublic static tlc2.value.impl.Value tlc2.module.TLC.PrintT(tlc2.value.impl.Value),\nbut it produced the following error:\nAttempted to compare integer 3 with non-integer:\n[s |-> 2, a |-> 1]",
    );
  });

  it("prints the keys of a function in the order they were written, as TLC's FcnRcdValue#deepNormalize leaves them", async () => {
    const body = [
      "CONSTANTS m1, m2",
      "Pair(b, a) == [a |-> a, b |-> b]",
      "ASSUME PrintT((m2 :> 1 @@ m1 :> 2) :> 0)",
      "ASSUME PrintT(Pair(2, 1) :> 0)",
      "ASSUME PrintT({(m2 :> 1 @@ m1 :> 2) :> 0})",
      "ASSUME PrintT(<<(m2 :> 1 @@ m1 :> 2)>> :> 0 @@ <<>> :> 1)",
      "ASSUME Print((m2 :> 1 @@ m1 :> 2) :> (m2 :> 1 @@ m1 :> 2), TRUE)",
    ].join("\n");
    expect((await checkPrinting(body, "CONSTANTS m1 = m1 m2 = m2")).printed).toEqual([
      "((m2 :> 1 @@ m1 :> 2) :> 0)",
      "([a |-> 1, b |-> 2] :> 0)",
      "{((m2 :> 1 @@ m1 :> 2) :> 0)}",
      "(<<>> :> 1 @@ <<(m2 :> 1 @@ m1 :> 2)>> :> 0)",
      "((m2 :> 1 @@ m1 :> 2) :> (m1 :> 2 @@ m2 :> 1))  TRUE",
    ]);
  });

  it("sorts the records of a constant definition, which TLC normalizes at startup", async () => {
    const body =
      "F(a) == a\nR == [b |-> 1, a |-> 2]\nASSUME PrintT(<<ToString(R), ToString(F(R)), ToString([b |-> 1, a |-> 2])>>)";
    expect((await checkPrinting(body)).printed).toEqual([
      '<<"[a |-> 2, b |-> 1]", "[a |-> 2, b |-> 1]", "[b |-> 1, a |-> 2]">>',
    ]);
  });

  it("keeps the records inside a set sorted once PrintT prints them, as TLC sorts the set it shares in place", async () => {
    const body = [
      "yy == 0",
      "zz == 0",
      "ASSUME LET S == {[zz |-> 1, yy |-> 2]} IN PrintT(ToString(S)) /\\ PrintT(S) /\\ PrintT(ToString(S))",
      "ASSUME LET T == <<[zz |-> 1, yy |-> 2]>> IN PrintT(T) /\\ PrintT(ToString(T))",
      "ASSUME LET U == <<{[zz |-> 1, yy |-> 2]}>> IN PrintT(U) /\\ PrintT(ToString(U))",
      "ASSUME LET W == {<<[zz |-> 1, yy |-> 2]>>} IN PrintT(W) /\\ PrintT(ToString(W))",
      "ASSUME LET X == [k \\in {1} |-> {[zz |-> 1, yy |-> 2]}] IN PrintT(X) /\\ PrintT(ToString(X))",
      "ASSUME LET Y == {[k \\in {1} |-> [zz |-> 1, yy |-> 2]]} IN PrintT(Y) /\\ PrintT(ToString(Y))",
      "ASSUME LET Z == {[zz |-> 1, yy |-> 2]} IN Print(Z, TRUE) /\\ PrintT(ToString(Z))",
    ].join("\n");
    expect((await checkPrinting(body)).printed).toEqual([
      '"{[zz |-> 1, yy |-> 2]}"',
      "{[yy |-> 2, zz |-> 1]}",
      '"{[yy |-> 2, zz |-> 1]}"',
      "<<[yy |-> 2, zz |-> 1]>>",
      '"<<[zz |-> 1, yy |-> 2]>>"',
      "<<{[yy |-> 2, zz |-> 1]}>>",
      '"<<{[yy |-> 2, zz |-> 1]}>>"',
      "{<<[yy |-> 2, zz |-> 1]>>}",
      '"{<<[yy |-> 2, zz |-> 1]>>}"',
      "<<{[yy |-> 2, zz |-> 1]}>>",
      '"<<{[yy |-> 2, zz |-> 1]}>>"',
      "{<<[yy |-> 2, zz |-> 1]>>}",
      '"{<<[yy |-> 2, zz |-> 1]>>}"',
      "{[yy |-> 2, zz |-> 1]}  TRUE",
      '"{[yy |-> 2, zz |-> 1]}"',
    ]);
  });

  it.each([
    ["(\\E e \\in {r} \\X {1, 2} : TRUE)", "[b |-> 2, a |-> 1]"],
    ["(\\A e \\in {r} \\X (1 .. 2) : TRUE)", "[b |-> 2, a |-> 1]"],
    ["(\\E e \\in [g : {r}, h : {1, 2}] : TRUE)", "[b |-> 2, a |-> 1]"],
    ["(\\E e \\in {1} \\X {r} \\X {1, 2} : TRUE)", "[b |-> 2, a |-> 1]"],
    ["(\\E e \\in ({r} \\X {1, 2}) \\cup {} : TRUE)", "[b |-> 2, a |-> 1]"],
    ["{e[2] : e \\in {r} \\X {1, 2}} # {}", "[b |-> 2, a |-> 1]"],
    ["DOMAIN [e \\in {r} \\X {1, 2} |-> 1] # {}", "[b |-> 2, a |-> 1]"],
    ["(\\E e \\in {r} \\X {1} : TRUE)", "[a |-> 1, b |-> 2]"],
    ["(\\E e \\in {1, 2} \\X {r} : TRUE)", "[a |-> 1, b |-> 2]"],
    ["(CHOOSE e \\in {r} \\X {1, 2} : TRUE)[2] = 1", "[a |-> 1, b |-> 2]"],
    [
      "LET S == {r} T == {1, 2} IN (\\E e \\in S, f \\in T : TRUE) /\\ (\\E e \\in S \\X T : TRUE)",
      "[a |-> 1, b |-> 2]",
    ],
    [
      "LET S == {r} T == {1, 2} IN (\\E f \\in T : TRUE) /\\ (\\E e \\in S \\X T : TRUE)",
      "[b |-> 2, a |-> 1]",
    ],
  ])(
    "prints a record as %s, as TLC's toSetEnum sorts a set of tuples or records only where a part is unsorted",
    async (condition, record) => {
      const body = [
        "Pair(b, a) == [a |-> a, b |-> b]",
        `ASSUME LET r == Pair(2, 1) IN (${condition}) /\\ PrintT(ToString(r))`,
      ].join("\n");
      expect((await checkPrinting(body)).printed).toEqual([`"${record}"`]);
    },
  );

  it("leaves a record in written order when \\ or \\cap keeps the tuple holding it, as TLC's SetEnumValue#diff and #cap ask only the right operand", async () => {
    const body = [
      "yy == 0",
      "zz == 0",
      "ASSUME LET t == <<2, [zz |-> 0, yy |-> 1]>> IN PrintT(<<3, 0>> \\in {t, <<1, 0>>} \\ {<<1, 0>>}) /\\ PrintT(ToString(t))",
      "ASSUME LET t == <<2, [zz |-> 0, yy |-> 1]>> IN PrintT(<<3, 0>> \\in {t, <<1, 0>>} \\cap {<<3, 0>>, t}) /\\ PrintT(ToString(t))",
      "ASSUME LET t == <<2, [zz |-> 0, yy |-> 1]>> IN PrintT(<<3, 0>> \\in {t, <<1, 0>>} \\ {}) /\\ PrintT(ToString(t))",
    ].join("\n");
    expect((await checkPrinting(body)).printed).toEqual([
      "FALSE",
      '"<<2, [zz |-> 0, yy |-> 1]>>"',
      "FALSE",
      '"<<2, [yy |-> 1, zz |-> 0]>>"',
      "FALSE",
      '"<<2, [zz |-> 0, yy |-> 1]>>"',
    ]);
  });

  it("sorts a record in a function's domain when two copies of the domain are compared, as TLC's SetEnumValue#equals and #compareTo compare every element", async () => {
    const body = [
      "yy == 0",
      "zz == 0",
      "ASSUME LET K == [yy |-> [zz |-> 0, yy |-> 2]] f == [k \\in {K} |-> 0] IN PrintT(f \\in [DOMAIN f -> {0, 1}]) /\\ PrintT(ToString(K))",
      "ASSUME LET K == [yy |-> [zz |-> 0, yy |-> 2]] f == [k \\in {K} |-> 0] IN PrintT(DOMAIN f = DOMAIN f) /\\ PrintT(ToString(K))",
      "ASSUME LET K == [yy |-> [zz |-> 0, yy |-> 2]] f == [k \\in {K} |-> 0] IN PrintT({DOMAIN f, DOMAIN f} = {}) /\\ PrintT(ToString(K))",
      "ASSUME LET K == [yy |-> [zz |-> 0, yy |-> 2]] f == [k \\in {K} |-> 0] IN PrintT(f) /\\ PrintT(ToString(K))",
    ].join("\n");
    expect((await checkPrinting(body)).printed).toEqual([
      "TRUE",
      '"[yy |-> [yy |-> 2, zz |-> 0]]"',
      "TRUE",
      '"[yy |-> [yy |-> 2, zz |-> 0]]"',
      "FALSE",
      '"[yy |-> [yy |-> 2, zz |-> 0]]"',
      "([yy |-> [zz |-> 0, yy |-> 2]] :> 0)",
      '"[yy |-> [zz |-> 0, yy |-> 2]]"',
    ]);
  });

  it("sorts a record in a function's range when TLCEval's copy of the function is compared with it, as TLC compares every value", async () => {
    const body = [
      "yy == 0",
      "zz == 0",
      "ASSUME LET r == [yy |-> [zz |-> 0, yy |-> 2]] IN PrintT(TLCEval(r) = r) /\\ PrintT(ToString(r))",
      "ASSUME LET r == <<[zz |-> 0, yy |-> 2]>> IN PrintT(TLCEval(r) = r) /\\ PrintT(ToString(r))",
      "ASSUME LET r == <<[zz |-> 0, yy |-> 2]>> IN PrintT({TLCEval(r), r} = {}) /\\ PrintT(ToString(r))",
      "ASSUME LET r == <<[zz |-> 0, yy |-> 2]>> IN PrintT(TLCEval(r)) /\\ PrintT(ToString(r))",
    ].join("\n");
    expect((await checkPrinting(body)).printed).toEqual([
      "TRUE",
      '"[yy |-> [yy |-> 2, zz |-> 0]]"',
      "TRUE",
      '"<<[yy |-> 2, zz |-> 0]>>"',
      "FALSE",
      '"<<[yy |-> 2, zz |-> 0]>>"',
      "<<[yy |-> 2, zz |-> 0]>>",
      '"<<[zz |-> 0, yy |-> 2]>>"',
    ]);
  });

  it("searches a set literal by halves once ToString prints it, as TLC's SetEnumValue#toString sorts the set in place", async () => {
    const output = await checkPrinting(
      "ASSUME LET S == {1, 1} IN PrintT(ToString(<<S>>)) /\\ PrintT([za |-> 1] \\in S)",
    );
    expect([output.printed, output.result.violation?.message]).toEqual([
      ['"<<{1}>>"'],
      "Attempted to compare record:\n[za |-> 1]\nwith non-record\n1",
    ]);
  });

  it("searches a set literal by halves once a function on it is built, as TLC's FcnLambdaValue#toFcnRcd sorts its domain in place", async () => {
    const output = await checkPrinting(
      "ASSUME LET S == {{1, 1}, {1, 2}} H == (2 :> 1 @@ 1 :> 1) IN PrintT([m \\in S |-> 0]) /\\ PrintT(H \\in S)",
    );
    expect([output.printed, output.result.violation?.message]).toEqual([
      ["({1} :> 0 @@ {1, 2} :> 0)"],
      "Attempted to compare the function <<1, 1>> with the value:\n{1, 2}",
    ]);
  });

  it("keeps the operands of a union that ToString prints unsorted, as TLC's SetCupValue#toString prints a new set", async () => {
    const output = await checkPrinting(
      "ASSUME LET S == {1, 1} IN PrintT(ToString(S \\cup {2})) /\\ PrintT([za |-> 1] \\in S)",
    );
    expect([output.printed, output.result.violation?.message]).toEqual([
      ['"{1, 2}"'],
      "Attempted to check equality of integer 1 with non-integer:\n[za |-> 1]",
    ]);
  });

  it("sorts a function that a set literal holding a lazy function compares as it prints, as TLC's compareTo normalizes both sides", async () => {
    const body = [
      'ASSUME LET G == ("b" :> 1 @@ "a" :> 2) IN PrintT(ToString({[k \\in {} |-> 0], G})) /\\ PrintT(ToString(G))',
      'ASSUME LET G == ("b" :> 1 @@ "a" :> 2) IN PrintT(ToString({G, [k \\in {} |-> 0]})) /\\ PrintT(ToString(G))',
      'ASSUME LET G == ("b" :> 1 @@ "a" :> 2) IN PrintT(ToString({G, ("d" :> 1 @@ "c" :> 2)})) /\\ PrintT(ToString(G))',
      'ASSUME <<{[k \\in {} |-> 0], ("b" :> 1 @@ "a" :> 2)}>>[3] = 0',
    ].join("\n");
    const output = await checkPrinting(body);
    expect([output.printed, output.result.violation?.message]).toEqual([
      [
        '"{<<>>, [a |-> 2, b |-> 1]}"',
        '"[a |-> 2, b |-> 1]"',
        '"{<<>>, [a |-> 2, b |-> 1]}"',
        '"[a |-> 2, b |-> 1]"',
        '"{[a |-> 2, b |-> 1], [d |-> 1, c |-> 2]}"',
        '"[a |-> 2, b |-> 1]"',
      ],
      "Attempted to access index 3 of tuple\n<<{<<>>, [a |-> 2, b |-> 1]}>>\nwhich is out of bounds.",
    ]);
  });

  it("sorts a function that DOMAIN reads and a record that TLC converts to a function, as TLC's FcnRcdValue#getDomain and RecordValue#toFcnRcd normalize them", async () => {
    const body = [
      "CONSTANTS m1, m2",
      "Pair(b, a) == [a |-> a, b |-> b]",
      'ASSUME LET F == (m2 :> "a" @@ m1 :> "b") IN PrintT(ToString(F)) /\\ PrintT(DOMAIN F) /\\ PrintT(ToString(F))',
      "ASSUME LET R == Pair(2, 1) IN PrintT(ToString(R)) /\\ PrintT(DOMAIN R) /\\ PrintT(ToString(R))",
      "ASSUME LET R == Pair(2, 1) IN PrintT(ToString(R @@ [c |-> 3])) /\\ PrintT(ToString(R))",
      "ASSUME LET R == Pair(2, 1) IN PrintT(ToString(TLCEval(R))) /\\ PrintT(ToString(R))",
      "ASSUME LET R == Pair(2, 1) IN R \\in Int \\X Int",
    ].join("\n");
    const output = await checkPrinting(body, "CONSTANTS m1 = m1 m2 = m2");
    expect([output.printed, output.result.violation?.message]).toEqual([
      [
        '"(m2 :> \\"a\\" @@ m1 :> \\"b\\")"',
        "{m1, m2}",
        '"(m1 :> \\"b\\" @@ m2 :> \\"a\\")"',
        '"[a |-> 1, b |-> 2]"',
        '{"b", "a"}',
        '"[a |-> 1, b |-> 2]"',
        '"[b |-> 2, a |-> 1, c |-> 3]"',
        '"[b |-> 2, a |-> 1]"',
        '"[b |-> 2, a |-> 1]"',
        '"[b |-> 2, a |-> 1]"',
      ],
      "Attempted to check if non-tuple\n[b |-> 2, a |-> 1]\nis in the set of tuples:\n(Int \\X Int)",
    ]);
  });

  it("sorts the functions and records inside a set that a comparison converts, as TLC's convertAndCache deep-normalizes the set it keeps", async () => {
    const body = [
      "CONSTANTS m1, m2",
      "Pair(b, a) == [a |-> a, b |-> b]",
      "ASSUME LET W == {Pair(2, 1)} \\X {1} IN PrintT(W = {}) /\\ PrintT(ToString(W))",
      "ASSUME LET W == {Pair(2, 1)} \\X {1} IN PrintT({} = W) /\\ PrintT(ToString(W))",
      "ASSUME LET V == [y : {1}] W == [x : {Pair(2, 1)}] IN PrintT({V, W} = {}) /\\ PrintT(ToString(W))",
      "ASSUME LET V == [y : {1}] W == [x : {Pair(2, 1)}] IN PrintT({W, V} = {}) /\\ PrintT(ToString(W))",
      "ASSUME LET V == {r \\in [y : {1}] : PrintT(r)} W == [x : {Pair(2, 1)}] IN PrintT({V, W} = {}) /\\ PrintT(ToString(W))",
      "ASSUME LET V == {r \\in [y : {1}] : PrintT(r)} W == [x : {Pair(2, 1)}] IN PrintT({W, V} = {}) /\\ PrintT(ToString(W))",
      "ASSUME LET W == [{1} -> {(m2 :> 1 @@ m1 :> 2)}] IN PrintT(W = {}) /\\ PrintT(ToString(W))",
      "ASSUME LET W == {<<(m2 :> 1 @@ m1 :> 2)>>} \\cup ({1} \\X {2}) IN PrintT(W = {}) /\\ PrintT(ToString(W))",
      "ASSUME LET W == {<<(m2 :> 1 @@ m1 :> 2)>>} \\cup {<<1, 2>>} IN PrintT(W = {}) /\\ PrintT(ToString(W))",
      "ASSUME LET W == SUBSET {(m2 :> 1 @@ m1 :> 2)} IN PrintT(W = {}) /\\ PrintT(ToString(W))",
      "ASSUME LET W == {x \\in {(m2 :> 1 @@ m1 :> 2)} : TRUE} IN PrintT(W = {}) /\\ PrintT(ToString(W))",
    ].join("\n");
    const output = await checkPrinting(body, "CONSTANTS m1 = m1 m2 = m2");
    expect(output.printed).toEqual([
      "FALSE",
      '"{<<[b |-> 2, a |-> 1], 1>>}"',
      "FALSE",
      '"{<<[a |-> 1, b |-> 2], 1>>}"',
      "FALSE",
      '"{[x |-> [b |-> 2, a |-> 1]]}"',
      "FALSE",
      '"{[x |-> [a |-> 1, b |-> 2]]}"',
      "[y |-> 1]",
      "FALSE",
      '"{[x |-> [b |-> 2, a |-> 1]]}"',
      "[y |-> 1]",
      "FALSE",
      '"{[x |-> [a |-> 1, b |-> 2]]}"',
      "FALSE",
      '"{<<(m1 :> 2 @@ m2 :> 1)>>}"',
      "FALSE",
      '"{<<(m1 :> 2 @@ m2 :> 1)>>, <<1, 2>>}"',
      "FALSE",
      '"{<<(m2 :> 1 @@ m1 :> 2)>>, <<1, 2>>}"',
      "FALSE",
      '"{{}, {(m1 :> 2 @@ m2 :> 1)}}"',
      "FALSE",
      '"{(m2 :> 1 @@ m1 :> 2)}"',
    ]);
  });

  it("sorts inside a set that a member test of an unsorted literal converts, as TLC's SetEnumValue#member compares each member until it finds the element", async () => {
    const body = [
      "CONSTANTS m1, m2",
      "ASSUME LET W == {{}} \\X {(m2 :> 1 @@ m1 :> 2)} IN PrintT({} \\in {W, {}}) /\\ PrintT(ToString(W))",
      "ASSUME LET W == {{}} \\X {(m2 :> 1 @@ m1 :> 2)} IN PrintT({} \\in {W}) /\\ PrintT(ToString(W))",
      "ASSUME LET W == {{}} \\X {(m2 :> 1 @@ m1 :> 2)} IN PrintT({} \\in {{}, W}) /\\ PrintT(ToString(W))",
      "ASSUME LET W == {{}} \\X {(m2 :> 1 @@ m1 :> 2)} IN PrintT({{}} \\subseteq {W, {}}) /\\ PrintT(ToString(W))",
      "ASSUME LET W == {{}} \\X {(m2 :> 1 @@ m1 :> 2)} S == {W, {}} IN PrintT(S = {}) /\\ PrintT({} \\in S) /\\ PrintT(ToString(W))",
    ].join("\n");
    const output = await checkPrinting(body, "CONSTANTS m1 = m1 m2 = m2");
    expect(output.printed).toEqual([
      "TRUE",
      '"{<<{}, (m1 :> 2 @@ m2 :> 1)>>}"',
      "FALSE",
      '"{<<{}, (m1 :> 2 @@ m2 :> 1)>>}"',
      "TRUE",
      '"{<<{}, (m2 :> 1 @@ m1 :> 2)>>}"',
      "TRUE",
      '"{<<{}, (m1 :> 2 @@ m2 :> 1)>>}"',
      "FALSE",
      "TRUE",
      '"{<<{}, (m2 :> 1 @@ m1 :> 2)>>}"',
    ]);
  });

  it("sorts a record in UNION of set literals only when it is compared, as TLC's UnionValue#union compares each element with the ones before it", async () => {
    const body = [
      "Pair(b, a) == [a |-> a, b |-> b]",
      "ASSUME PrintT(ToString(UNION {{Pair(2, 1)}, {}}))",
      "ASSUME PrintT(ToString(UNION {{Pair(2, 1)}}))",
      "ASSUME LET W == UNION {{}, {Pair(2, 1)}} IN PrintT(ToString(W))",
      "ASSUME PrintT(ToString(UNION {{<<Pair(2, 1), Pair(4, 3)>>}, {<<Pair(2, 5), Pair(4, 3)>>}}))",
      "ASSUME PrintT(ToString(UNION {{<<Pair(2, 1), Pair(4, 3)>>, <<Pair(2, 5), Pair(4, 3)>>}}))",
      "ASSUME LET P == Pair(2, 1) IN PrintT(ToString(UNION {{P}, {P}}))",
      "ASSUME PrintT(ToString(UNION {{Pair(2, 1)}, {Pair(2, 1)}}))",
    ].join("\n");
    const output = await checkPrinting(body);
    expect(output.printed).toEqual([
      '"{[a |-> 1, b |-> 2]}"',
      '"{[a |-> 1, b |-> 2]}"',
      '"{[a |-> 1, b |-> 2]}"',
      '"{<<[b |-> 2, a |-> 1], [a |-> 3, b |-> 4]>>, <<[b |-> 2, a |-> 5], [a |-> 3, b |-> 4]>>}"',
      '"{<<[b |-> 2, a |-> 1], [a |-> 3, b |-> 4]>>, <<[b |-> 2, a |-> 5], [a |-> 3, b |-> 4]>>}"',
      '"{[b |-> 2, a |-> 1]}"',
      '"{[b |-> 2, a |-> 1]}"',
    ]);
  });

  it("compares the fields of two record sets in TLC's string order, as SetOfRcdsValue#equals stops at the first unequal field", async () => {
    const body = [
      "Pair(b, a) == [a |-> a, b |-> b]",
      'ASSUME PrintT([a : {1}, b : {1, 2}] = [a : {"x"}, b : {1}])',
      'ASSUME PrintT([b : {1, 2}, a : {1}] = [b : {1}, a : {"x"}])',
      "ASSUME LET V == [a : {1, 2}, b : {Pair(2, 1)}] IN PrintT(V = [a : {1}, b : {Pair(2, 1)}]) /\\ PrintT(ToString(V))",
      "ASSUME PrintT([a : {1}, b : {1}] = [a : {1}, b : {1}])",
    ].join("\n");
    const output = await checkPrinting(body);
    expect(output.printed).toEqual([
      "FALSE",
      "FALSE",
      "FALSE",
      '"{[b |-> [b |-> 2, a |-> 1], a |-> 1], [b |-> [b |-> 2, a |-> 1], a |-> 2]}"',
      "TRUE",
    ]);
  });

  it("sorts inside a set that a comparison of records, tuples or functions converts, as their equals passes each value as the receiver", async () => {
    const body = [
      "Pair(b, a) == [a |-> a, b |-> b]",
      "ASSUME LET W == {Pair(2, 1)} \\X {1} IN PrintT([f |-> W] = [f |-> {}]) /\\ PrintT(ToString(W))",
      "ASSUME LET W == {Pair(2, 1)} \\X {1} IN PrintT(<<W, 1>> = <<{}, 1>>) /\\ PrintT(ToString(W))",
      "ASSUME LET W == {Pair(2, 1)} \\X {1} IN PrintT(<<1, W>> = <<2, {}>>) /\\ PrintT(ToString(W))",
      "ASSUME LET W == {Pair(2, 1)} \\X {1} IN PrintT((1 :> W) = (1 :> {})) /\\ PrintT(ToString(W))",
      "ASSUME LET W == [x : {Pair(2, 1)}] IN PrintT(<<W>> = <<{}>>) /\\ PrintT(ToString(W))",
      "ASSUME LET W == [{1} -> {Pair(2, 1)}] IN PrintT(<<W>> = <<{}>>) /\\ PrintT(ToString(W))",
      "ASSUME LET W == SUBSET {Pair(2, 1)} IN PrintT(<<W>> = <<{}>>) /\\ PrintT(ToString(W))",
      "ASSUME LET W == {Pair(2, 1)} \\X {1} IN PrintT(<<{}>> = <<W>>) /\\ PrintT(ToString(W))",
      "ASSUME LET W == {Pair(2, 1)} \\X {1} IN PrintT(<<W>> \\in {<<{}>>}) /\\ PrintT(ToString(W))",
      "ASSUME LET W == {Pair(2, 1)} \\X {1} IN PrintT(<<{}>> \\in {<<W>>}) /\\ PrintT(ToString(W))",
    ].join("\n");
    const output = await checkPrinting(body);
    expect(output.printed).toEqual([
      "FALSE",
      '"{<<[b |-> 2, a |-> 1], 1>>}"',
      "FALSE",
      '"{<<[b |-> 2, a |-> 1], 1>>}"',
      "FALSE",
      '"{<<[a |-> 1, b |-> 2], 1>>}"',
      "FALSE",
      '"{<<[b |-> 2, a |-> 1], 1>>}"',
      "FALSE",
      '"{[x |-> [b |-> 2, a |-> 1]]}"',
      "FALSE",
      '"{<<[b |-> 2, a |-> 1]>>}"',
      "FALSE",
      '"{{}, {[b |-> 2, a |-> 1]}}"',
      "FALSE",
      '"{<<[a |-> 1, b |-> 2], 1>>}"',
      "FALSE",
      '"{<<[a |-> 1, b |-> 2], 1>>}"',
      "FALSE",
      '"{<<[b |-> 2, a |-> 1], 1>>}"',
    ]);
  });

  it("sorts the keys of f @@ g that hold lazy sets as TLC's FcnRcdValue#sort does, which makes the first key the receiver", async () => {
    const body = [
      "Pair(b, a) == [a |-> a, b |-> b]",
      "ASSUME LET V == [x : {Pair(2, 1)}] W == {} IN PrintT(V :> 1 @@ W :> 2) /\\ PrintT(ToString(V))",
      "ASSUME LET V == {Pair(2, 1)} \\X {1} W == {} IN PrintT(V :> 1 @@ W :> 2) /\\ PrintT(ToString(V))",
      "ASSUME LET V == [{1} -> {Pair(2, 1)}] W == {} IN PrintT(V :> 1 @@ W :> 2) /\\ PrintT(ToString(V))",
      "ASSUME LET V == {Pair(2, 1)} \\X {Pair(4, 3)} W == {Pair(2, 5)} \\X {Pair(4, 3)} IN PrintT([f |-> V] :> 1 @@ [f |-> W] :> 2) /\\ PrintT(ToString(V)) /\\ PrintT(ToString(W))",
    ].join("\n");
    const output = await checkPrinting(body);
    expect(output.printed).toEqual([
      "({} :> 2 @@ {[x |-> [b |-> 2, a |-> 1]]} :> 1)",
      '"{[x |-> [b |-> 2, a |-> 1]]}"',
      "({} :> 2 @@ {<<[b |-> 2, a |-> 1], 1>>} :> 1)",
      '"{<<[b |-> 2, a |-> 1], 1>>}"',
      "({} :> 2 @@ {<<[b |-> 2, a |-> 1]>>} :> 1)",
      '"{<<[b |-> 2, a |-> 1]>>}"',
      "( [f |-> {<<[b |-> 2, a |-> 1], [b |-> 4, a |-> 3]>>}] :> 1 @@\n  [f |-> {<<[b |-> 2, a |-> 5], [a |-> 3, b |-> 4]>>}] :> 2 )",
      '"{<<[b |-> 2, a |-> 1], [b |-> 4, a |-> 3]>>}"',
      '"{<<[b |-> 2, a |-> 5], [a |-> 3, b |-> 4]>>}"',
    ]);
  });

  it("compares a product, record set or function set inside another value part by part, as TLC's equals sorts only the records it reaches", async () => {
    const body = [
      "Pair(b, a) == [a |-> a, b |-> b]",
      "ASSUME LET V == {1} \\X {Pair(2, 1)} IN PrintT(<<V>> = <<{1, 2} \\X {Pair(2, 1)}>>) /\\ PrintT(ToString(V))",
      "ASSUME LET V == {Pair(2, 1)} \\X {1, 2} IN PrintT(<<{Pair(2, 1)} \\X {1}>> = <<V>>) /\\ PrintT(ToString(V))",
      "ASSUME LET V == [a : {1}, c : {Pair(2, 1)}] IN PrintT([f |-> V] = [f |-> [a : {1, 2}, c : {Pair(2, 1)}]]) /\\ PrintT(ToString(V))",
      "ASSUME LET V == [{1} -> {Pair(2, 1)}] IN PrintT((1 :> V) = (1 :> [{1, 2} -> {Pair(2, 1)}])) /\\ PrintT(ToString(V))",
      "ASSUME LET V == {1} \\X {Pair(2, 1)} IN PrintT({<<V>>} = {<<{1, 2} \\X {Pair(2, 1)}>>}) /\\ PrintT(ToString(V))",
    ].join("\n");
    const output = await checkPrinting(body);
    expect(output.printed).toEqual([
      "FALSE",
      '"{<<1, [a |-> 1, b |-> 2]>>}"',
      "FALSE",
      '"{<<[b |-> 2, a |-> 1], 1>>, <<[b |-> 2, a |-> 1], 2>>}"',
      "FALSE",
      '"{[a |-> 1, c |-> [a |-> 1, b |-> 2]]}"',
      "FALSE",
      '"{<<[a |-> 1, b |-> 2]>>}"',
      "FALSE",
      '"{<<1, [a |-> 1, b |-> 2]>>}"',
    ]);
  });

  it.each([
    '<<{1} \\X {1, 2}>> = <<{"x"} \\X {1}>>',
    '<<{1} \\X {1, 2}>> # <<{"x"} \\X {1}>>',
    '[f |-> {1} \\X {1, 2}] = [f |-> {"x"} \\X {1}]',
    '(1 :> ({1} \\X {1, 2})) = (1 :> ({"x"} \\X {1}))',
    '[s \\in {{1} \\X {1, 2}} |-> 0] = [s \\in {{"x"} \\X {1}} |-> 0]',
    '{<<{1} \\X {1, 2}>>} = {<<{"x"} \\X {1}>>}',
    '<<[a : {1}, b : {1, 2}]>> = <<[a : {"x"}, b : {1}]>>',
    '<<[{1} -> {1, 2}]>> = <<[{"x"} -> {1}]>>',
    '[i \\in {1} |-> {1} \\X {1, 2}] = <<{"x"} \\X {1}>>',
  ])(
    "fails on %s as TLC's equals does, which compares the parts of the sets inside before their sizes",
    async (expression) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS TLC\nASSUME ${expression}\n====`,
        config: "",
      });
      expect(result.violation?.message).toBe(
        'Attempted to check equality of integer 1 with non-integer:\n"x"',
      );
    },
  );

  it("tests membership in a set literal against each member with its equals, as TLC's ValueVec#search does until the set is sorted", async () => {
    const sets = "LET V == {Pair(2, 1)} \\X {Pair(4, 3)} W == {Pair(2, 5)} \\X {Pair(4, 3)} IN ";
    const body = [
      "Pair(b, a) == [a |-> a, b |-> b]",
      `ASSUME ${sets}PrintT(<<W>> \\in {<<V>>}) /\\ PrintT(ToString(V))`,
      `ASSUME ${sets}PrintT(<<V>> \\in {<<W>>}) /\\ PrintT(ToString(W))`,
      `ASSUME ${sets}PrintT(<<W>> \\notin {<<V>>}) /\\ PrintT(ToString(V))`,
      `ASSUME ${sets}PrintT({<<W>>} \\subseteq {<<V>>}) /\\ PrintT(ToString(V))`,
      `ASSUME ${sets}PrintT([f |-> W] \\in {[f |-> V]}) /\\ PrintT(ToString(V))`,
      `ASSUME ${sets}PrintT((1 :> W) \\in {(1 :> V)}) /\\ PrintT(ToString(V))`,
    ].join("\n");
    const output = await checkPrinting(body);
    expect(output.printed).toEqual([
      "FALSE",
      '"{<<[b |-> 2, a |-> 1], [a |-> 3, b |-> 4]>>}"',
      "FALSE",
      '"{<<[b |-> 2, a |-> 5], [a |-> 3, b |-> 4]>>}"',
      "TRUE",
      '"{<<[b |-> 2, a |-> 1], [a |-> 3, b |-> 4]>>}"',
      "FALSE",
      '"{<<[b |-> 2, a |-> 1], [a |-> 3, b |-> 4]>>}"',
      "FALSE",
      '"{<<[b |-> 2, a |-> 1], [a |-> 3, b |-> 4]>>}"',
      "FALSE",
      '"{<<[b |-> 2, a |-> 1], [a |-> 3, b |-> 4]>>}"',
    ]);
  });

  it("leaves what a set literal holds unsorted until an operation sorts the literal, as TLC's SetEnumValue compares its elements only when it normalizes", async () => {
    const pairs = "LET r == Pair(2, 1) s == Pair(4, 3) IN ";
    const body = [
      "Pair(b, a) == [a |-> a, b |-> b]",
      `ASSUME ${pairs}PrintT(DOMAIN <<{r, s}>>) /\\ PrintT(ToString(r)) /\\ PrintT(ToString(s))`,
      `ASSUME ${pairs}PrintT(r \\in {r, s}) /\\ PrintT(ToString(r)) /\\ PrintT(ToString(s))`,
      `ASSUME ${pairs}PrintT({r} \\subseteq {r, s}) /\\ PrintT(ToString(s))`,
      `ASSUME ${pairs}PrintT(DOMAIN <<{r, s} \\cup {}, SUBSET {r, s}, [f |-> {r, s}], TLCEval({r, s})>>) /\\ PrintT(ToString(r))`,
      `ASSUME ${pairs}PrintT(DOMAIN <<{<<r>>, <<s>>}, {{r}, {s}}, {<<r>>, <<r>>}>>) /\\ PrintT(ToString(r))`,
      `ASSUME ${pairs}PrintT({r, s} = {r, s}) /\\ PrintT(ToString(r)) /\\ PrintT(ToString(s))`,
      `ASSUME ${pairs}PrintT(DOMAIN <<{{r, s}, {s}}>>) /\\ PrintT(ToString(r)) /\\ PrintT({{r, s}, {s}} = {{s}, {s, r}}) /\\ PrintT(ToString(r))`,
      `ASSUME ${pairs}LET S == {r, s} IN PrintT((S :> 1)[S]) /\\ PrintT(ToString(r)) /\\ PrintT(ToString(s))`,
      "ASSUME LET V == {Pair(2, 1)} \\X {1, 2} W == {Pair(4, 3)} \\X {1, 2} IN PrintT(DOMAIN <<{[f |-> W], [f |-> V]}>>) /\\ PrintT(ToString(W))",
      "ASSUME LET V == {Pair(2, 1)} \\X {1} W == {Pair(4, 3)} \\X {1} IN PrintT(DOMAIN <<{[f |-> W], [f |-> V]}>>) /\\ PrintT(ToString(V)) /\\ PrintT(ToString(W))",
      'ASSUME LET T == {"b", "a"} IN PrintT(DOMAIN <<{<<T>>, <<T>>}>>) /\\ <<1>> \\in T',
    ].join("\n");
    const output = await checkPrinting(body);
    expect([output.printed, output.result.violation?.message]).toEqual([
      [
        "1..1",
        '"[a |-> 1, b |-> 2]"',
        '"[a |-> 3, b |-> 4]"',
        "TRUE",
        '"[b |-> 2, a |-> 1]"',
        '"[a |-> 3, b |-> 4]"',
        "TRUE",
        '"[a |-> 3, b |-> 4]"',
        "1..4",
        '"[a |-> 1, b |-> 2]"',
        "1..3",
        '"[a |-> 1, b |-> 2]"',
        "TRUE",
        '"[b |-> 2, a |-> 1]"',
        '"[b |-> 4, a |-> 3]"',
        "1..1",
        '"[a |-> 1, b |-> 2]"',
        "TRUE",
        '"[b |-> 2, a |-> 1]"',
        "1",
        '"[b |-> 2, a |-> 1]"',
        '"[b |-> 4, a |-> 3]"',
        "1..1",
        '"{<<[a |-> 3, b |-> 4], 1>>, <<[a |-> 3, b |-> 4], 2>>}"',
        "1..1",
        '"{<<[a |-> 1, b |-> 2], 1>>}"',
        '"{<<[a |-> 3, b |-> 4], 1>>}"',
        "1..1",
      ],
      'Attempted to check equality of string "b" with non-string:\n<<1>>',
    ]);
  });

  it.each([
    ["ToString(W)", "[a |-> 1, b |-> 2]"],
    ["{} = W", "[b |-> 2, a |-> 1]"],
    ["ToString({<<W>>, <<{}>>})", "[b |-> 2, a |-> 1]"],
  ])(
    "sorts the elements of a tuple set in %s only where its parts aren't sorted yet, as TLC's toSetEnum marks the set it builds",
    async (expression, record) => {
      const output = await checkPrinting(
        `Pair(b, a) == [a |-> a, b |-> b]\nASSUME LET r == Pair(2, 1) W == {r} \\X {1, 2} IN PrintT(${expression}) /\\ PrintT(ToString(W))`,
      );
      expect(output.printed[1]).toBe(`"{<<${record}, 1>>, <<${record}, 2>>}"`);
    },
  );

  it.each([
    "{x \\in ({r} \\X {1, 2}) \\X {1} : FALSE} = {}",
    "{x \\in {1} \\X ({r} \\X {1, 2}) : FALSE} = {}",
    "{x \\in ({r} \\X {1, 2}) \\X {1} : x[1][2] = 1} # {}",
    "{x \\in [a : {r} \\X {1, 2}] : FALSE} = {}",
    "{x \\in [{1} -> {r} \\X {1, 2}] : FALSE} = {}",
  ])(
    "keeps the record in %s in written order, as TLC's SetPredValue#elements sorts no product inside a product",
    async (expression) => {
      const output = await checkPrinting(
        `Pair(b, a) == [a |-> a, b |-> b]\nASSUME LET r == Pair(2, 1) IN ${expression} /\\ PrintT(ToString(r))`,
      );
      expect(output.printed).toEqual(['"[a |-> 1, b |-> 2]"']);
    },
  );

  it.each([
    ["{r} \\X {1, 2}", "{x \\in W : TRUE}"],
    ["{r} \\X {1, 2}", "W \\ {}"],
    ["{r} \\X {1, 2}", "{x \\in W \\ {} : TRUE}"],
    ["[g : {r}, h : {1, 2}]", "{x \\in W : TRUE}"],
    ["[{r} -> {1, 2}]", "{x \\in W : TRUE}"],
  ])(
    "keeps the records in W == %s in written order in %s once Cardinality(W) has sorted W's parts, as TLC's toSetEnum does",
    async (set, expression) => {
      const values = `LET r == Pair(2, 1) W == ${set} IN`;
      const body = [
        "Card == INSTANCE FiniteSets",
        "Pair(b, a) == [a |-> a, b |-> b]",
        `ASSUME ${values} PrintT(ToString(${expression})) /\\ PrintT(ToString(r))`,
        `ASSUME ${values} Card!Cardinality(W) = 2 /\\ PrintT(ToString(${expression})) /\\ PrintT(ToString(r))`,
      ].join("\n");
      for (const coverage of [undefined, 1]) {
        const printed = (await checkPrinting(body, "", coverage)).printed;
        expect([printed[1], printed[3]]).toEqual(['"[b |-> 2, a |-> 1]"', '"[a |-> 1, b |-> 2]"']);
      }
    },
  );

  it.each([
    ["W = {} /\\ PrintT(W)", "FALSE", "[a |-> 1, b |-> 2]"],
    ["W = {} /\\ PrintT({W})", "FALSE", "[a |-> 1, b |-> 2]"],
    ["W = {} /\\ Ext!TLCFP(W) # 0", "FALSE", "[a |-> 1, b |-> 2]"],
    ["Ext!TLCFP(<<W>>) # 0", "FALSE", "[b |-> 2, a |-> 1]"],
    ["W # {} /\\ PrintT(W)", "TRUE", "[b |-> 2, a |-> 1]"],
    ["PrintT(W)", "FALSE", "[b |-> 2, a |-> 1]"],
  ])(
    "sorts only the elements that a converted filter kept in %s where P is %s, as TLC's convertAndCache replaces inVal",
    async (expression, predicate, record) => {
      const output = await checkPrinting(
        `Ext == INSTANCE TLCExt\nPair(b, a) == [a |-> a, b |-> b]\nASSUME LET r == Pair(2, 1) W == {x \\in {r} \\X {1} : ${predicate}} IN ${expression} /\\ PrintT(ToString(r))`,
      );
      expect(output.printed.at(-1)).toBe(`"${record}"`);
    },
  );

  it.each([
    ["{r} \\X {1, 2}", "[b |-> 2, a |-> 1]"],
    ["{1, 2} \\X {r}", "[a |-> 1, b |-> 2]"],
    ["{1, 2} \\X {r} \\X {3, 4}", "[b |-> 2, a |-> 1]"],
    ["{1} \\X ({r} \\X {1, 2})", "[b |-> 2, a |-> 1]"],
    ["[a : {1, 2}, b : {r}]", "[b |-> 2, a |-> 1]"],
    ["[{r} -> {1, 2}]", "[b |-> 2, a |-> 1]"],
    ["[{1, 2} -> {r}]", "[a |-> 1, b |-> 2]"],
  ])(
    "sorts a record that two keys of [e \\in %s |-> 1] compare with itself, as TLC's FcnLambdaValue#toFcnRcd does",
    async (domain, record) => {
      const output = await checkPrinting(
        `Pair(b, a) == [a |-> a, b |-> b]\nASSUME LET r == Pair(2, 1) f == [e \\in ${domain} |-> 1] IN f # <<>> /\\ PrintT(ToString(r))`,
      );
      expect(output.printed).toEqual([`"${record}"`]);
    },
  );

  it.each([
    ["S \\X T", "{r} \\X {1, 2}", "{<<W>>, <<W>>}"],
    ["a record set", "[g : {r}, h : {1, 2}]", "{<<W>>, <<W>>}"],
    ["a function set", "[{1, 2} -> {r}]", "{<<W>>, <<W>>}"],
    ["a filter", "{e \\in {r} \\X {1, 2} : TRUE}", "{<<W>>, <<W>>}"],
    ["a filter next to a set", "{e \\in {r} \\X {1, 2} : TRUE}", "{W, {}}"],
    ["SUBSET", "SUBSET ({r} \\X {1, 2})", "{<<W>>, <<W>>}"],
    ["two equal SUBSETs", "SUBSET {r}", "{<<W>>, <<SUBSET {r}>>}"],
    ["UNION", "UNION {{r} \\X {1, 2}}", "{<<W>>, <<W>>}"],
    ["\\cup", "({r} \\X {1, 2}) \\cup ({s} \\X {1, 2})", "{<<W>>, <<W>>}"],
  ])(
    "sorts a set literal that holds %s only once an operation reads the literal, as TLC's SetEnumValue normalizes late",
    async (_kind, lazySet, literal) => {
      const values = `LET r == Pair(2, 1) s == Pair(4, 3) W == ${lazySet} IN`;
      const body = [
        "Pair(b, a) == [a |-> a, b |-> b]",
        `ASSUME ${values} DOMAIN <<${literal}>> # {} /\\ PrintT(ToString(r))`,
        `ASSUME ${values} (\\E e \\in ${literal} : TRUE) /\\ PrintT(ToString(r))`,
      ].join("\n");
      expect((await checkPrinting(body)).printed).toEqual([
        '"[a |-> 1, b |-> 2]"',
        '"[b |-> 2, a |-> 1]"',
      ]);
    },
  );

  it("sorts a set literal that a function applies to the identical key, as TLC's FcnRcdValue#select calls equals", async () => {
    const output = await checkPrinting(
      [
        "Pair(b, a) == [a |-> a, b |-> b]",
        "ASSUME LET S == {[f |-> <<1>>], [f |-> Pair(2, 1)]} IN PrintT((S :> 1)[S])",
      ].join("\n"),
    );
    expect([output.printed, output.result.violation?.message]).toEqual([
      [],
      "Attempted to compare record:\n[a |-> 1, b |-> 2]\nwith non-record\n<<1>>",
    ]);
  });

  it.each([
    ["{7} \\in {S, {7}}", true],
    ["{7} \\in {S, {7}, 1}", true],
    ['{7} \\in {S, {7}, "x"}', true],
    ["{7} \\in {S, {7}, [a |-> 1]}", true],
    ['{{7}} \\subseteq {S, {7}, "x"}', true],
    ["{7} \\in {{7}, S, 1}", false],
    ["0..2 # S", true],
    ["S # 0..2", true],
    ["<<0..2>> # <<S>>", true],
    ["S \\in SUBSET {0, 2}", true],
    ["S \\notin SUBSET {0}", true],
    ["S \\in SUBSET Nat", true],
    ["{0} \\in SUBSET S", false],
  ])(
    'searches S == {2, 0} for "b" after %s as TLC does, whose SetEnumValue#equals sorts both sets and SubsetValue#member sorts the candidate',
    async (expression, isSorted) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers, FiniteSets\nASSUME LET S == {2, 0} IN (${expression}) /\\ "b" \\in S\n====`,
        config: "",
      });
      expect(result.violation?.message).toBe(
        isSorted
          ? 'Attempted to compare string "b" with non-string:\n2'
          : 'Attempted to check equality of integer 2 with non-integer:\n"b"',
      );
    },
  );

  it("keeps a set literal of a record and a tuple unsorted, as TLC's SetEnumValue#cup checks each element with equals", async () => {
    const output = await checkPrinting(
      [
        "Pair(b, a) == [a |-> a, b |-> b]",
        "ASSUME LET S == {[b |-> 2, a |-> 2], <<Pair(2, 1)>>} IN PrintT(S \\cup {<<[b |-> 2, a |-> 0]>>})",
      ].join("\n"),
    );
    expect([output.printed, output.result.violation?.message]).toEqual([
      [],
      "Attempted to check equality of record:\n[b |-> 2, a |-> 2]\nwith non-record\n<<[b |-> 2, a |-> 0]>>",
    ]);
  });

  it("prints a record in written order when TLC's RecordValue#compareTo fails on a tuple of the same length", async () => {
    const output = await checkPrinting(
      [
        "Pair(b, a) == [a |-> a, b |-> b]",
        "ASSUME LET s == Pair(1, 0) IN PrintT({m : m \\in {<<<<1, 2>>, s>>, <<s, <<3, 4>>>>}})",
      ].join("\n"),
    );
    expect([output.printed, output.result.violation?.message]).toEqual([
      [],
      "Attempted to compare record:\n[a |-> 0, b |-> 1]\nwith non-record\n<<1, 2>>",
    ]);
  });

  it("fails on a record in a sorted set of tuples of another length, as TLC's ValueVec#search makes the record the receiver", async () => {
    const output = await checkPrinting(
      "ASSUME LET s == [zb |-> 2, za |-> 0, zc |-> 0] S == {<<1, 2>>} IN PrintT(S) /\\ PrintT(s \\in S)",
    );
    expect([output.printed, output.result.violation?.message]).toEqual([
      ["{<<1, 2>>}"],
      "Attempted to compare record:\n[zb |-> 2, za |-> 0, zc |-> 0]\nwith non-record\n<<1, 2>>",
    ]);
  });

  it("prints a record in written order when TLC's RecordValue#equals fails on a tuple of the same length", async () => {
    const output = await checkPrinting(
      [
        "Order == [zb |-> 0, za |-> 0, zc |-> 0]",
        "ASSUME LET F == <<2, 0, 1>> H == [zc |-> 1, za |-> 1, zb |-> 2] IN PrintT(<<H>> = <<F>>)",
      ].join("\n"),
    );
    expect([output.printed, output.result.violation?.message]).toEqual([
      [],
      "Attempted to check equality of record:\n[zc |-> 1, za |-> 1, zb |-> 2]\nwith non-record\n<<2, 0, 1>>",
    ]);
  });

  it("fails on a record key that @@ adds to tuple keys, as TLC's sort makes the record the receiver", async () => {
    const output = await checkPrinting(
      "ASSUME LET J == <<2, 0, 2>> K == <<1, 0, 2>> P == [zb |-> 2, za |-> 1] IN PrintT((P :> 0) @@ (K :> 2 @@ J :> 1))",
    );
    expect(output.printed).toEqual([]);
    expect(output.result.violation?.message).toContain(
      "Attempted to compare record:\n[zb |-> 2, za |-> 1]\nwith non-record\n<<1, 0, 2>>",
    );
  });

  it.each([
    '<<{1} \\X {1, 2}>> \\in {<<{"x"} \\X {1}>>}',
    '{<<{1} \\X {1, 2}>>} \\subseteq {<<{"x"} \\X {1}>>}',
  ])(
    "fails on %s as TLC's ValueVec#search does, which makes the member the receiver of equals",
    async (expression) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS TLC\nASSUME ${expression}\n====`,
        config: "",
      });
      expect(result.violation?.message).toBe(
        'Attempted to check equality of string "x" with non-string:\n1',
      );
    },
  );

  it("searches a set literal by halves once \\subseteq has sorted it, as TLC's SetEnumValue#member does", async () => {
    const printed: string[] = [];
    await check({
      source: [
        "---- MODULE M ----",
        "EXTENDS FiniteSets, TLC",
        "CONSTANTS m1, m2",
        "ASSUME LET V == {(m2 :> 1 @@ m1 :> 1), (m2 :> 1 @@ m1 :> 0)}",
        "           W == {[za |-> 0, zb |-> 0], [za |-> 0, zb |-> 1], [za |-> 1, zb |-> 0]}",
        "       IN PrintT(W \\subseteq V) /\\ PrintT(Cardinality(V \\cap W))",
        "====",
      ].join("\n"),
      config: "CONSTANTS m1 = m1 m2 = m2",
      onPrint: (text) => printed.push(text),
    });
    expect(printed).toEqual(["FALSE", "0"]);
  });

  const sortedSearch = 'Attempted to compare string "b" with non-string:\n2';
  const writtenSearch = 'Attempted to check equality of integer 2 with non-integer:\n"b"';
  it.each([
    ["\\E x \\in S : x = 0", sortedSearch],
    ["Cardinality(S) = 2", sortedSearch],
    ["Cardinality([a : S]) = 2", sortedSearch],
    ["Cardinality([S -> {1}]) = 1", writtenSearch],
    ["\\E f \\in [S -> {1}] : TRUE", sortedSearch],
    ["[S -> {1}] # {}", sortedSearch],
    ["Cardinality([{1} -> S]) = 2", sortedSearch],
    ["Cardinality({x \\in S : TRUE}) = 2", sortedSearch],
    ["Cardinality(UNION {S, {5}}) = 3", writtenSearch],
    ["(CHOOSE x \\in S : TRUE) \\in Nat", sortedSearch],
    ["S = {0, 2}", sortedSearch],
    ["S \\subseteq {0, 2}", sortedSearch],
    ["{0, 2} \\subseteq S", writtenSearch],
    ["\\A r \\in S \\ {5} : TRUE", writtenSearch],
    ["{5} \\cup S = {0, 2, 5}", sortedSearch],
    ["5 \\in {5} \\cup S", sortedSearch],
    ["0 \\in (0..1) \\cup S", sortedSearch],
    ["S \\cup {5} = {0, 2, 5}", writtenSearch],
    ["5 \\notin {} \\cup S", writtenSearch],
  ])(
    'searches S == {2, 0} for "b" after %s as TLC does, by halves only once TLC has sorted S',
    async (expression, message) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers, FiniteSets\nASSUME LET S == {2, 0} IN (${expression}) /\\ "b" \\in S\n====`,
        config: "",
      });
      expect(result.violation?.message).toBe(message);
    },
  );

  it.each([
    ["<<S>>", '({5} \\cup S = {0, 2, 5}) /\\ "b" \\in T[1]', sortedSearch],
    ["[f |-> S]", '({5} \\cup S = {0, 2, 5}) /\\ "b" \\in T.f', sortedSearch],
    ["<<S>>", '(S \\cup {5} = {0, 2, 5}) /\\ "b" \\in T[1]', writtenSearch],
  ])(
    "searches S == {2, 0} through T == %s after %s as TLC does, which sorts the one set both hold in place",
    async (definition, expression, message) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers\nASSUME LET S == {2, 0} T == ${definition} IN ${expression}\n====`,
        config: "",
      });
      expect(result.violation?.message).toBe(message);
    },
  );

  it("sorts the copy PrintT makes of f @@ g from the order f @@ g is written in, as TLC's deepCopy does", async () => {
    const sets = "LET V == {Pair(2, 1)} \\X {Pair(4, 3)} W == {Pair(2, 5)} \\X {Pair(4, 3)} IN ";
    const body = [
      "Pair(b, a) == [a |-> a, b |-> b]",
      `ASSUME ${sets}PrintT(<<W>> :> 2 @@ <<V>> :> 1) /\\ PrintT(ToString(V)) /\\ PrintT(ToString(W))`,
    ].join("\n");
    const output = await checkPrinting(body);
    expect(output.printed).toEqual([
      "( <<{<<[b |-> 2, a |-> 1], [a |-> 3, b |-> 4]>>}>> :> 1 @@\n  <<{<<[b |-> 2, a |-> 5], [b |-> 4, a |-> 3]>>}>> :> 2 )",
      '"{<<[b |-> 2, a |-> 1], [a |-> 3, b |-> 4]>>}"',
      '"{<<[b |-> 2, a |-> 5], [b |-> 4, a |-> 3]>>}"',
    ]);
  });

  it.each([
    "Permutations(S) # {}",
    "RandomElement(S) \\in Nat",
    "RandomElement([S -> {1}]) # <<>>",
    "RandomElement([{} -> S]) = <<>>",
    "RandomElement([a : S]).a \\in Nat",
    "RandomElement({1} \\X S)[2] \\in Nat",
    "SetToBag(S) # <<>>",
    "RandomSubset(1, S) # {}",
    "RandomSubset(0, S) = {}",
    "RandomSubset(1, [S -> {1}]) # {}",
    "RandomSubset(1, [a : S]) # {}",
    "RandomSubset(1, {1} \\X S) # {}",
    "RandomSetOfSubsets(1, 1, S) # {}",
    "RandomSetOfSubsets(1, 1, {S}) # {}",
  ])(
    'searches S == {2, 0} for "b" by halves after %s, as the TLC, Bags and Randomization operators normalize the set they enumerate',
    async (expression) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers, TLC, Bags, Randomization\nASSUME LET S == {2, 0} IN (${expression}) /\\ "b" \\in S\n====`,
        config: "",
      });
      expect(result.violation?.message).toBe(sortedSearch);
    },
  );

  it('searches a set of bags for "b" by halves after BagUnion, as Bags#BagUnion normalizes it', async () => {
    const result = await check({
      source: `---- MODULE M ----\nEXTENDS TLC, Bags\nASSUME LET T == {(2 :> 1), (1 :> 1)} IN (BagUnion(T) # <<>>) /\\ "b" \\in T\n====`,
      config: "",
    });
    expect(result.violation?.message).toBe(
      'Attempted to compare string "b" with non-string:\n(2 :> 1)',
    );
  });

  it.each([
    ["{F(1), F(2), F(3)}", ["2  0", "1  0", "3  0"]],
    ["{F(4), F(2), F(1), F(3), F(5)}", ["2  0", "4  0", "1  0", "3  0", "5  0"]],
    ["{F(k) : k \\in {5, 3, 1, 4, 2}}", ["2  0", "1  0", "3  0", "4  0", "5  0"]],
  ])(
    "evaluates the recursive functions of %s in the order TLC's sort compares them",
    async (set, expected) => {
      const run = await checkPrinting(
        `VARIABLE x\nF(c) == LET r[n \\in 0..0] == IF n = 0 THEN Print(c, n) ELSE r[n - 1] IN r\nInit == x \\in ${set}\nNext == UNCHANGED x`,
        "INIT Init\nNEXT Next",
      );
      expect(run.printed).toEqual(expected);
    },
  );

  it.each([
    ["x = (F(2) \\in {F(1), F(3), F(4)})", ["1  1", "2  2", "3  3", "4  4"]],
    ["x \\in {F(2), F(1)} \\ {F(3)}", ["3  3", "2  2", "1  1"]],
    ["x \\in {F(1), F(3)} \\cup {F(2)}", ["1  1", "2  2", "3  3"]],
    ["x \\in {F(k) : k \\in 1..3} \\cup {F(0)}", ["1  1", "0  0", "2  2", "3  3"]],
    ["x \\in UNION {{F(1)}, {F(2)}}", ["1  1", "2  2"]],
    ["x = ({F(1), {k \\in SUBSET {1} : k = {1 \\div 0}}} = {})", []],
  ])(
    "evaluates the recursive functions of a set in %s as TLC does, which sorts the set only once it needs it sorted",
    async (init, expected) => {
      const run = await checkPrinting(
        `VARIABLE x\nF(c) == LET r[n \\in 0..0] == IF n = 0 THEN Print(c, c) ELSE r[n - 1] IN r\nInit == ${init}\nNext == UNCHANGED x`,
        "INIT Init\nNEXT Next",
      );
      expect(run.printed).toEqual(expected);
    },
  );

  it.each([
    [
      "x = {F(2), F(1)}",
      'x\' = x /\\ "a" \\in x',
      'Attempted to compare string "a" with non-string:\n(0 :> 2)',
    ],
    [
      "x = 0",
      'x\' = 1 /\\ LET S == {F(2), F(1)} IN Print(S, TRUE) /\\ "a" \\in S',
      'Attempted to compare string "a" with non-string:\n(0 :> 2)',
    ],
    ["x = {1, 2}", 'x\' = x /\\ "a" \\in x', 'Attempted to compare string "a" with non-string:\n2'],
    [
      "x = 0",
      'x\' = 1 /\\ LET S == {[a |-> 2], [a |-> 1]} IN PrintT(S) /\\ "a" \\in S',
      'Attempted to compare string "a" with non-string:\n[a |-> 2]',
    ],
    [
      "x = 0",
      'x\' = 1 /\\ "a" \\in {2, 1}',
      'Attempted to check equality of integer 2 with non-integer:\n"a"',
    ],
    [
      "x = {F(2), F(1)}",
      'x\' = x /\\ x \\ {"a"} = {}',
      'Attempted to check equality of string "a" with non-string:\n(0 :> 1)',
    ],
    [
      "x = {[a |-> 2], [a |-> 1]}",
      'x\' = x /\\ x \\ {"a"} = {}',
      'Attempted to check equality of string "a" with non-string:\n[a |-> 1]',
    ],
    [
      "x = 0",
      'x\' = 1 /\\ {[a |-> 2], [a |-> 1]} \\ {"a"} = {}',
      'Attempted to check equality of string "a" with non-string:\n[a |-> 2]',
    ],
    [
      "x = <<{}>>",
      "x' = [x EXCEPT ![1] = {2, 1}] /\\ \"a\" \\in x'[1]",
      'Attempted to check equality of integer 2 with non-integer:\n"a"',
    ],
    [
      "x = <<<<{}>>>>",
      "x' = [x EXCEPT ![1] = <<{2, 1}>>] /\\ \"a\" \\in x'[1][1]",
      'Attempted to check equality of integer 2 with non-integer:\n"a"',
    ],
    [
      "x = <<[c |-> {}]>>",
      "x' = [x EXCEPT ![1] = [c |-> {2, 1}]] /\\ \"a\" \\in x'[1].c",
      'Attempted to check equality of integer 2 with non-integer:\n"a"',
    ],
  ])(
    "searches the set in %s, %s as TLC does, which sorts a set literal in place as it fingerprints or prints it",
    async (init, next, message) => {
      const run = await checkPrinting(
        `VARIABLE x\nF(c) == LET r[n \\in 0..0] == IF n = 0 THEN c ELSE r[n - 1] IN r\nInit == ${init}\nNext == ${next}`,
        "INIT Init\nNEXT Next",
      );
      expect(run.result.failure?.message).toBe(
        `TLC threw an unexpected exception.\nThis was probably caused by an error in the spec or model.\nSee the User Output or TLC Console for clues to what happened.\nThe exception was a java.lang.RuntimeException\n: ${message}`,
      );
    },
  );

  it("searches a set literal that EXCEPT stores as sorted once TLC fingerprints the function", async () => {
    const run = await checkPrinting(
      'VARIABLE x\nInit == x = <<{}>>\nNext == x\' = [x EXCEPT ![1] = {2, 1}]\nInv == "a" \\notin x[1]',
      "INIT Init\nNEXT Next\nINVARIANT Inv",
    );
    expect(run.result.failure?.message).toBe(
      'Evaluating invariant Inv failed.\nAttempted to compare string "a" with non-string:\n2',
    );
  });

  it.each([
    ["<<", ">>", "<<>>", "<<  >>"],
    ["{", "}", "{}", "{  }"],
  ])("PrintT prints %s nested 6,000 deep", async (open, close, empty, printedEmpty) => {
    const run = await checkPrinting(
      `VARIABLES x, y\nInit == x = ${empty} /\\ y = 0\nNext == y < 60 /\\ y' = y + 1 /\\ x' = ${`${open} `.repeat(100)}x${` ${close}`.repeat(100)}\nInv == y = 60 => PrintT(x)`,
      "INIT Init\nNEXT Next\nINVARIANT Inv\nCHECK_DEADLOCK FALSE\n",
    );
    expect(run.printed).toEqual([
      `${`${open} `.repeat(6000)}${printedEmpty}${` ${close}`.repeat(6000)}`,
    ]);
  });
});

const NESTED_TUPLE_LINES = Array.from({ length: 10 }, () => "<<1, 2, 3, 4, 5, 6, 7, 8, 9, 10>>");

describe("line breaking matches TLC's pretty printer", () => {
  it.each([
    ["[x \\in 1..10 |-> [y \\in 1..10 |-> y]]", `<< ${NESTED_TUPLE_LINES.join(",\n   ")} >>`],
    [
      "[x \\in 1..5 |-> [fielda |-> x, fieldb |-> 1..x]]",
      "<< [fielda |-> 1, fieldb |-> 1..1],\n   [fielda |-> 2, fieldb |-> 1..2],\n   [fielda |-> 3, fieldb |-> 1..3],\n   [fielda |-> 4, fieldb |-> 1..4],\n   [fielda |-> 5, fieldb |-> 1..5] >>",
    ],
    [
      "[x \\in 1..3 |-> [y \\in 1..3 |-> [z \\in 1..3 |-> <<x, y, z>>]]]",
      "<< << <<<<1, 1, 1>>, <<1, 1, 2>>, <<1, 1, 3>>>>,\n      <<<<1, 2, 1>>, <<1, 2, 2>>, <<1, 2, 3>>>>,\n      <<<<1, 3, 1>>, <<1, 3, 2>>, <<1, 3, 3>>>> >>,\n   << <<<<2, 1, 1>>, <<2, 1, 2>>, <<2, 1, 3>>>>,\n      <<<<2, 2, 1>>, <<2, 2, 2>>, <<2, 2, 3>>>>,\n      <<<<2, 3, 1>>, <<2, 3, 2>>, <<2, 3, 3>>>> >>,\n   << <<<<3, 1, 1>>, <<3, 1, 2>>, <<3, 1, 3>>>>,\n      <<<<3, 2, 1>>, <<3, 2, 2>>, <<3, 2, 3>>>>,\n      <<<<3, 3, 1>>, <<3, 3, 2>>, <<3, 3, 3>>>> >> >>",
    ],
    [
      "[fieldaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa |-> <<1, 2>>]",
      "[ fieldaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa |->\n      <<1, 2>> ]",
    ],
    [
      "[x \\in 2..9 |-> x * 100000000]",
      "( 2 :> 200000000 @@\n  3 :> 300000000 @@\n  4 :> 400000000 @@\n  5 :> 500000000 @@\n  6 :> 600000000 @@\n  7 :> 700000000 @@\n  8 :> 800000000 @@\n  9 :> 900000000 )",
    ],
    [
      '<<"a\\"b", "cccccccccccccccccccccccccccccccccccccccccccc", "dddddddddddddddddddddddddddddd">>',
      '<<"a\\"b", "cccccccccccccccccccccccccccccccccccccccccccc", "dddddddddddddddddddddddddddddd">>',
    ],
    [
      '[x \\in {"key_1", "key_2", "key 3"} |-> <<"an_item", "<_>", "a string of text">>]',
      '( "key_1" :> <<"an_item", "<_>", "a string of text">> @@\n  "key_2" :> <<"an_item", "<_>", "a string of text">> @@\n  "key 3" :> <<"an_item", "<_>", "a string of text">> )',
    ],
    [
      '[x \\in 1..3 |-> [field_a |-> x, fieldb |-> "a string of text"]]',
      '<<[field_a |-> 1, fieldb |-> "a string of text"], [field_a |-> 2, fieldb |-> "a string of text"], [field_a |-> 3, fieldb |-> "a string of text"]>>',
    ],
  ])("prints %s across lines", async (expression, text) => {
    expect((await checkPrinting(`ASSUME PrintT(${expression})`)).printed).toEqual([text]);
  });

  it.each([
    ["a value that fits on one line", '[a |-> "s_t", b |-> <<"u">>]'],
    [
      "a value with an underscore in a name, where TLC's parser fails",
      `<<${'[a |-> "s_t", b |-> <<"u">>], '.repeat(1000)}[c_d |-> 1]>>`,
    ],
  ])("prints %s as it is without parsing it", async (_kind, text) => {
    const session = new Session();
    session.connect();
    await session.post("Profiler.enable");
    await session.post("Profiler.startPreciseCoverage", { callCount: true, detailed: false });
    const printed = prettyPrint(text);
    const coverage = await session.post("Profiler.takePreciseCoverage");
    session.disconnect();
    const callCounts = new Map(
      coverage.result
        .filter((script) => script.url.endsWith("pretty-print.ts"))
        .flatMap((script) => script.functions)
        .map((block) => [block.functionName, block.ranges[0].count]),
    );
    expect(printed).toBe(text);
    expect(callCounts.get("prettyPrint")).toBe(1);
    expect(callCounts.get("parsePrinted") ?? 0).toBe(0);
  });

  const FUNCTION_LINES = Array.from(
    { length: 9 },
    (_value, index) => `${index + 1} :> ${index + 1}000`,
  );
  const FUNCTION_TEXT = `( 0 :> 0 @@\n  ${FUNCTION_LINES.join(" @@\n  ")} )`;

  it.each([
    [
      "SortSeq([a : {1, 2}, b : BOOLEAN], LAMBDA u, w : TRUE) = <<>>",
      "The first argument of SortSeq should be a natural number, but instead it is:\n{ [a |-> 1, b |-> FALSE],\n  [a |-> 1, b |-> TRUE],\n  [a |-> 2, b |-> FALSE],\n  [a |-> 2, b |-> TRUE] }",
    ],
    [
      "[n \\in 0..9 |-> n * 1000] = {}",
      `Attempted to check equality of the function ${FUNCTION_TEXT} with the value:\n{}`,
    ],
    [
      "1 \\in [n \\in 0..9 |-> n * 1000]",
      `Attempted to check if the value:\n1\nis an element of the function ${FUNCTION_TEXT}`,
    ],
  ])("breaks the value in the error of %s", async (expression, message) => {
    expect((await checkPrinting(`ASSUME ${expression}`)).result.violation?.message).toBe(message);
  });

  it("breaks the value in a failed Assert", async () => {
    expect(
      (await checkPrinting("ASSUME Assert(FALSE, [x \\in 1..10 |-> [y \\in 1..10 |-> y]])")).result
        .violation?.message,
    ).toBe(
      `The first argument of Assert evaluated to FALSE; the second argument was:\n<< ${NESTED_TUPLE_LINES.join(",\n   ")} >>`,
    );
  });
});

describe("functions over infinite domains print like TLC", () => {
  it.each([
    [
      "ASSUME PrintT([n \\in Nat |-> n])",
      "[n \\in Nat |-> <expression line 3, col 30 to line 3, col 30 of module M>]",
    ],
    [
      "ASSUME PrintT([n, m \\in Nat |-> n])",
      "[n \\in Nat |-> <expression line 3, col 33 to line 3, col 33 of module M>]",
    ],
    [
      "ASSUME PrintT([n \\in Nat, m \\in 1..2 |-> n])",
      "[n \\in Nat, m \\in 1..2 |-> <expression line 3, col 42 to line 3, col 42 of module M>]",
    ],
    [
      "ASSUME PrintT([<<a, b>> \\in Nat \\X Nat |-> a])",
      "[<<a, b>> \\in (Nat \\X Nat) |-> <expression line 3, col 44 to line 3, col 44 of module M>]",
    ],
    [
      "ASSUME PrintT([n \\in Nat |->\n  n + 1])",
      "[n \\in Nat |-> <expression line 4, col 3 to line 4, col 7 of module M>]",
    ],
    [
      "ASSUME PrintT([[n \\in Int |-> n] EXCEPT ![1] = 5])",
      "[n \\in Int |-> <expression line 3, col 31 to line 3, col 31 of module M>]",
    ],
    [
      "f[n \\in Nat] == IF n = 0 THEN 0 ELSE f[n - 1]\nASSUME PrintT(f)",
      "[n \\in Nat |-> <expression line 3, col 17 to line 3, col 45 of module M>]",
    ],
    ["ASSUME PrintT([n \\in Nat |-> 100])", "[n \\in Nat |-> <expression 100>]"],
    ["ASSUME PrintT([n \\in Nat |-> \\h1F])", "[n \\in Nat |-> <expression \\h1F>]"],
    [
      "ASSUME PrintT(ToString([n \\in Nat \\ {1} |-> n]))",
      '"[n \\\\in Nat \\\\ ({1}) |-> <expression line 3, col 45 to line 3, col 45 of module M>]"',
    ],
  ])("prints %s with its parameters and body location", async (body, text) => {
    expect((await checkPrinting(body)).printed).toEqual([text]);
  });
});
