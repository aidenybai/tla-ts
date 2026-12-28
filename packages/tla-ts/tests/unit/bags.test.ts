import { describe, expect, it } from "vite-plus/test";
import { check } from "../../src";
import { checkFixture, checkInitAndNext } from "./check-harness";

const checkBagsFixture = (name: string, onPrint?: (text: string) => void) =>
  checkFixture("bags", name, name, { onPrint });

const checkBags = (body: string) =>
  check({
    source: `---- MODULE M ----\nEXTENDS Integers, FiniteSets, TLC, Bags\nCONSTANT C\nVARIABLE x\nInit == x = 0\nNext == x' = x\n${body}\n====`,
    config: "CONSTANT C = C\nINIT Init\nNEXT Next",
  });

const getPassedLines = (numbers: number[]) => numbers.map((number) => `"Test ${number} OK"  TRUE`);

const getPrintedLines = async (next: string) => {
  const printed: string[] = [];
  await check({
    source: `---- MODULE M ----\nEXTENDS Integers, FiniteSets, Sequences, TLC, Bags\nVARIABLE x\nInit == x = 0\nNext == x' = x /\\ ${next}\n====`,
    config: "INIT Init\nNEXT Next",
    onPrint: (text) => printed.push(text),
  });
  return printed;
};

describe("the Bags module matches TLC", () => {
  it("evaluates every assumption in TLC's BagsTest", async () => {
    const result = await checkBagsFixture("BagsTest");
    expect(result.status).toBe("success");
    expect([result.generatedStates, result.distinctStates]).toEqual([0, 0]);
  });

  it("sorts a record that it reads but not a function, as TLC's Bags#toFcnRcd converts a record and copies a function", async () => {
    const printed: string[] = [];
    await check({
      source: [
        "---- MODULE M ----",
        "EXTENDS Integers, TLC, Bags",
        "CONSTANTS m1, m2",
        "Pair(b, a) == [a |-> a, b |-> b]",
        'ASSUME LET R == Pair(2, 1) IN PrintT(CopiesIn("a", R)) /\\ PrintT(ToString(R))',
        "ASSUME LET R == Pair(2, 1) IN PrintT(BagToSet(R)) /\\ PrintT(ToString(R))",
        "ASSUME LET F == (m2 :> 1 @@ m1 :> 2) IN PrintT(BagToSet(F)) /\\ PrintT(ToString(F))",
        "====",
      ].join("\n"),
      config: "CONSTANTS m1 = m1 m2 = m2",
      onPrint: (text) => printed.push(text),
    });
    expect(printed).toEqual([
      "1",
      '"[b |-> 2, a |-> 1]"',
      '{"b", "a"}',
      '"[b |-> 2, a |-> 1]"',
      "{m1, m2}",
      '"(m2 :> 1 @@ m1 :> 2)"',
    ]);
  });

  it.each([
    [
      "test36",
      [
        ...getPassedLines([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]),
        '"TLC Fails Tests 11 & 12 because SubBag not implemented"  TRUE',
        ...getPassedLines([13, 14, 15, 16]),
      ],
    ],
    ["test50", getPassedLines([1, 2, 3, 4, 5, 6, 7])],
  ])("prints what TLC prints for its %s suite test", async (name, lines) => {
    const printed: string[] = [];
    const result = await checkBagsFixture(name, (text) => printed.push(text));
    expect(result.status).toBe("success");
    expect([result.generatedStates, result.distinctStates, result.depth]).toEqual([2, 1, 1]);
    expect(printed).toEqual(lines);
  });

  it("evaluates SubBag by its TLA+ definition", async () => {
    const result = await checkBags(
      'Bag1 == SetToBag({"a", "b"})\nBag2 == Bag1 (+) SetToBag({"a"})\nASSUME Bag1 \\in SubBag(Bag2) /\\ Cardinality(SubBag(Bag2)) = 6\nASSUME Cardinality(SubBag(<<2, 1, 3>>)) = 24 /\\ SubBag(EmptyBag) = {EmptyBag}\nASSUME SubBag(<<2, 1>>) = {<<>>, <<1>>, <<2>>, (2 :> 1), <<1, 1>>, <<2, 1>>}',
    );
    expect(result.status).toBe("success");
  });

  it("accepts the values that TLC's Java overrides accept", async () => {
    const result = await checkBags(
      'ASSUME ~IsABag(C) /\\ ~IsABag("abc") /\\ ~IsABag({1})\nASSUME <<0, -1, 2>> (-) EmptyBag = (3 :> 2)\nASSUME BagUnion({1}) = 1 /\\ BagUnion({<<0>>, <<1>>}) = <<1>>\nASSUME <<0>> \\sqsubseteq EmptyBag /\\ ~(<<1>> \\sqsubseteq <<-3>>)\nASSUME BagOfAll(LAMBDA n : n \\div 2, <<1, 2, 3, 4>>) = (0 :> 1 @@ 1 :> 5 @@ 2 :> 4)\nASSUME ~BagIn(C, <<1>>) /\\ ~BagIn(1, <<0>>) /\\ CopiesIn(2, <<1, 0>>) = 0',
    );
    expect(result.status).toBe("success");
  });

  it.each([
    [
      "BagCardinality(<<0>>)",
      "Applying BagCardinality to the following value,\nwhich is not a bag:\n<<0>>",
    ],
    ["<<0>> (+) EmptyBag", "The first argument of (+) should be a bag, but instead it is:\n<<0>>"],
    ["EmptyBag (-) 1", "The second argument of (-) should be a bag, but instead it is:\n1"],
    [
      'BagIn(1, <<"a">>)',
      'The second argument of BagIn should be a bag, but instead it is:\n<<"a">>',
    ],
    [
      "BagUnion({1, 2})",
      "Attempted to apply BagUnion to the following set, whose\nelement is not a bag:\n{1, 2}",
    ],
    [
      "BagUnion(Nat)",
      "Applying BagUnion to the following value,\nwhich is not a finite enumerable set:\nNat",
    ],
    [
      "SetToBag(Nat)",
      "Applying BagToSet to the following value,\nwhich is not a function with a finite domain:\nNat",
    ],
    [
      "1 \\sqsubseteq EmptyBag",
      "Applying \\sqsubseteq to the following value,\nwhich is not a function with a finite domain:\n1",
    ],
    [
      "BagOfAll(LAMBDA n : n, 1)",
      "The second argument of BagOfAll should be a function with a finite domain, but instead it is:\n1",
    ],
    ["<<2147483647>> (+) <<1>>", "Overflow when computing 2147483647+1"],
    ["<<2>> (-) <<-2147483647>>", "Overflow when computing 2--2147483647"],
    ['SubBag(<<"a">>)', 'The first argument of >= should be an integer, but instead it is:\n"a"'],
  ])("rejects %s", async (expression, message) => {
    const result = await checkBags(`ASSUME PrintT(${expression})`);
    expect(result.status).toBe("assumption-violation");
    expect(result.violation?.message).toBe(message);
  });

  it.each([
    ["1", 'Attempted to compare integer 1 with non-integer:\n"g"'],
    ["<<1>>", 'Attempted to compare the function <<1>> with the value:\n"g"'],
  ])(
    "searches BagToSet of a record by halves for %s, as TLC's Bags#BagToSet reads the domain of the sorted function it converts the record to",
    async (element, message) => {
      const result = await checkBags(
        `ASSUME PrintT(${element} \\in BagToSet([f |-> 1, g |-> 2, h |-> 3]))`,
      );
      expect(result.status).toBe("assumption-violation");
      expect(result.violation?.message).toBe(message);
    },
  );

  const FILTER_REASON =
    "Attempted to enumerate { x \\in S : p(x) } when S:\nNat\nis not enumerable";

  it.each([
    ["SetToBag({n \\in Nat : n < 3})", "SetToBag", FILTER_REASON],
    [
      "SetToBag(Nat \\cup {1})",
      "SetToBag",
      "Attempted to enumerate S \\cup T when S:\n{1}\nand T:\nNat\nare not both enumerable",
    ],
    ["BagUnion({n \\in Nat : n < 3})", "BagUnion", FILTER_REASON],
    [
      "BagUnion([Nat -> {1}])",
      "BagUnion",
      "Attempted to enumerate a set of the form [D -> R],but the domain D:\nNat\ncannot be enumerated.",
    ],
  ])(
    "reports the error of enumerating the set in %s from inside the Java override, in Init and in Next",
    async (expression, operator, reason) => {
      const message = `Attempted to apply the operator overridden by the Java method\npublic static tlc2.value.impl.Value tlc2.module.Bags.${operator}(tlc2.value.impl.Value),\nbut it produced the following error:\n${reason}`;
      expect(await checkInitAndNext("Integers, Sequences, TLC, Bags", expression)).toEqual([
        message,
        75,
        0,
        `TLC threw an unexpected exception.\nThis was probably caused by an error in the spec or model.\nSee the User Output or TLC Console for clues to what happened.\nThe exception was a java.lang.RuntimeException\n: ${message}`,
        75,
        1,
      ]);
    },
  );

  it.each([
    [
      "SetToBag(Seq({1}))",
      "Applying BagToSet to the following value,\nwhich is not a function with a finite domain:\nSeq({1})",
    ],
    [
      "BagUnion(Seq({1}))",
      "Applying BagUnion to the following value,\nwhich is not a finite enumerable set:\nSeq({1})",
    ],
  ])(
    "rejects the set in %s that TLC's toSetEnum leaves unenumerated, in Init and in Next",
    async (expression, message) => {
      expect(await checkInitAndNext("Integers, Sequences, TLC, Bags", expression)).toEqual([
        message,
        75,
        0,
        message,
        255,
        1,
      ]);
    },
  );

  it.each([
    [
      '<<"a">> (-) EmptyBag',
      'The first argument of (-) should be a bag, but instead it is:\n<<"a">>',
    ],
    [
      '<<1>> (-) <<"a">>',
      'The second argument of (-) should be a bag, but instead it is:\n<<"a">>',
    ],
    [
      '<<"a">> \\sqsubseteq EmptyBag',
      'Applying \\sqsubseteq to the following value,\nwhich is not a bag:\n<<"a">>',
    ],
    [
      '<<1>> \\sqsubseteq <<"a">>',
      'Applying \\sqsubseteq to the following value,\nwhich is not a bag:\n<<"a">>',
    ],
    [
      'BagUnion({1 :> "a", 1 :> "b"})',
      'Attempted to apply BagUnion to the following set, whose\nelement is not a bag:\n{<<"a">>, <<"b">>}',
    ],
    [
      'BagOfAll(LAMBDA e : TRUE, <<"a", 1>>)',
      'The second argument of BagOfAll should be a bag, but instead it is:\n<<"a", 1>>',
    ],
  ])("reports a count that isn't an integer in %s as not a bag", async (expression, message) => {
    const result = await checkBags(`ASSUME PrintT(${expression})`);
    expect(result.violation?.message).toBe(message);
  });

  it.each([
    ["3 (+) EmptyBag", "The first argument of (+) should be a bag, but instead it is:\n3"],
    ["EmptyBag (+) 3", "The second argument of (+) should be a bag, but instead it is:\n3"],
    ["BagIn(1, 3)", "The second argument of BagIn should be a bag, but instead it is:\n3"],
    ["CopiesIn(1, 3)", "The second argument of CopiesIn should be a bag, but instead it is:\n3"],
  ])("reports a value that isn't a function in %s as not a bag", async (expression, message) => {
    const result = await checkBags(`ASSUME PrintT(${expression})`);
    expect(result.violation?.message).toBe(message);
  });

  it.each([
    '<<"a">> (-) EmptyBag',
    '<<"a">> \\sqsubseteq EmptyBag',
    'BagOfAll(LAMBDA e : TRUE, <<"a", 1>>)',
    "IsABag([n \\in Nat |-> 1])",
    "SubBag(<<0>>)",
  ])("fails to evaluate %s", async (expression) => {
    expect((await checkBags(`ASSUME PrintT(${expression})`)).status).toBe("assumption-violation");
  });

  it.each([
    ['BagOfAll(LAMBDA e : "c", <<1>>) = ("c" :> 1)'],
    ["LET H(e) == 1 IN BagOfAll(H, <<1>>) = (1 :> 1)"],
    ['LET H(e) == "c"\n    G(Op(_)) == BagOfAll(Op, <<1>>)\nIN G(H) = ("c" :> 1)'],
  ])("applies an operator with a literal body in %s", async (expression) => {
    expect((await checkBags(`ASSUME ${expression}`)).status).toBe("success");
  });

  it.each([
    ['("b" :> 1) (+) ("a" :> 1)', '"[b |-> 1, a |-> 1]"'],
    ['BagUnion({"c" :> 1 @@ "a" :> 1, "b" :> 1})', '"[b |-> 1, a |-> 1, c |-> 1]"'],
    ['BagOfAll(LAMBDA e : IF e = 1 THEN "b" ELSE "a", SetToBag({1, 2}))', '"[b |-> 1, a |-> 1]"'],
    ['(("b" :> 1) (+) ("a" :> 1)) (-) ("c" :> 1)', '"[b |-> 1, a |-> 1]"'],
    ['<<("b" :> 1) (+) ("a" :> 1)>>', '"<<[b |-> 1, a |-> 1]>>"'],
    ['[("b" :> 1) (+) ("a" :> 1) EXCEPT !["b"] = 2]', '"[b |-> 2, a |-> 1]"'],
    ['SetToBag({"b", "a"})', '"[a |-> 1, b |-> 1]"'],
  ])("keeps the order in which TLC's Bags builds %s", async (expression, line) => {
    expect(await getPrintedLines(`PrintT(ToString(${expression}))`)).toEqual([line]);
  });

  it.each([
    [
      'LET g == (F :> 1) (+) ({9} :> 2) IN PrintT("a") /\\ DOMAIN g # {} /\\ PrintT("b") /\\ PrintT(g)',
      ['"n"', '"a"', "{}", "{1}", "{}", "{1}", '"b"', "({9} :> 2 @@ {{}, {1}} :> 1)"],
    ],
    [
      'LET g == (F :> 1) (+) ({9} :> 2) IN PrintT("a") /\\ g[{9}] = 2 /\\ PrintT("b")',
      ['"n"', '"a"', "{}", "{1}", "{}", "{1}", '"b"'],
    ],
    [
      'LET g == BagOfAll(LAMBDA e : IF e = 1 THEN F ELSE {9}, SetToBag({1, 2})) IN PrintT("a") /\\ DOMAIN g # {} /\\ PrintT("b") /\\ PrintT(g)',
      ['"n"', '"a"', "{}", "{1}", "{}", "{1}", '"b"', "({9} :> 1 @@ {{}, {1}} :> 1)"],
    ],
    [
      'LET g == [n \\in {F, {9}} |-> 2] (-) ({9} :> 1) IN PrintT("a") /\\ DOMAIN g # {} /\\ PrintT("b") /\\ PrintT(g)',
      ['"n"', '"a"', "{}", "{1}", "{}", "{1}", "{}", "{1}", '"b"', "({9} :> 1 @@ {{}, {1}} :> 2)"],
    ],
  ])(
    "compares the lazy keys of the bag in %s as TLC's first normalize does",
    async (body, lines) => {
      expect(
        await getPrintedLines(
          `PrintT("n") /\\ LET F == {s \\in SUBSET {1} : PrintT(s)} IN ${body}`,
        ),
      ).toEqual(lines);
    },
  );

  it.each([
    ["(F :> 1) (+) ({9} :> 2)", '"({{}, {1}} :> 1 @@ {9} :> 2)"'],
    ["((F :> 1) (+) ({9} :> 2)) (-) ({9} :> 1)", '"({{}, {1}} :> 1 @@ {9} :> 1)"'],
    [
      "BagOfAll(LAMBDA e : IF e = 1 THEN F ELSE {9}, SetToBag({1, 2}))",
      '"({{}, {1}} :> 1 @@ {9} :> 1)"',
    ],
  ])(
    "prints %s in its written order once its lazy keys are sorted, as TLC's ToString prints an unnormalized bag",
    async (expression, line) => {
      expect(
        await getPrintedLines(
          `PrintT("n") /\\ LET F == {s \\in SUBSET {1} : PrintT(s)} IN PrintT(ToString(${expression}))`,
        ),
      ).toEqual(['"n"', "{}", "{1}", "{}", "{1}", line]);
    },
  );

  it.each([
    ["((Ku1 :> 5 @@ Ka1 :> 1) \\sqsubseteq SetToBag({Kd1}))", ["success", undefined]],
    [
      '((Ka1 :> "s") \\sqsubseteq SetToBag({Kd1}))',
      ["error", 'Applying \\sqsubseteq to the following value,\nwhich is not a bag:\n(a_1 :> "s")'],
    ],
    [
      "CopiesIn(Kd1, (Ka2 :> 2 @@ Ka1 :> 1))",
      [
        "error",
        "Attempted to apply the operator overridden by the Java method\npublic static tlc2.value.impl.IntValue tlc2.module.Bags.CopiesIn(tlc2.value.impl.Value,tlc2.value.impl.Value),\nbut it produced the following error:\nAttempted to check equality of the differently-typed model values d_1 and a_2",
      ],
    ],
    [
      "BagIn(Kd1, (Ka2 :> 2 @@ Ka1 :> 1))",
      [
        "error",
        "Attempted to apply the operator overridden by the Java method\npublic static tlc2.value.IBoolValue tlc2.module.Bags.BagIn(tlc2.value.impl.Value,tlc2.value.impl.Value),\nbut it produced the following error:\nAttempted to check equality of the differently-typed model values d_1 and a_2",
      ],
    ],
  ])(
    "reads the keys of the bags in %s in the order TLC's Bags holds them",
    async (value, expected) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS TLC, Bags\nCONSTANTS Ka1, Ka2, Ku1, Kd1\nVARIABLE x\nInit == x = ${value}\nNext == UNCHANGED x\n====`,
        config: "CONSTANTS\nKa1 = a_1\nKa2 = a_2\nKu1 = u1\nKd1 = d_1\nINIT Init\nNEXT Next",
      });
      expect([result.status, result.failure?.message]).toEqual(expected);
    },
  );

  it("applies an operator whose body is not a literal", async () => {
    const result = await checkBags(
      "ASSUME BagOfAll(LAMBDA e : TRUE, <<1>>) = (TRUE :> 1)\nASSUME LET H(e) == -1 IN BagOfAll(H, <<1, 1>>) = (-1 :> 2)\nASSUME BagOfAll(LAMBDA e : C, <<1>>) = (C :> 1)",
    );
    expect(result.status).toBe("success");
  });
});
