import { describe, expect, it } from "vite-plus/test";
import { check, parseModule } from "../../src";
import { createSanyError, createSemanticError } from "../../src/errors";
import { SANY_STANDARD_MODULES } from "../../src/sany/modules";

describe("level checking matches SANY", () => {
  const checkDefinition = (definition: string) =>
    check({
      source: `---- MODULE M ----\nVARIABLE x\nF == ${definition}\nInit == x = 0\nNext == x' = x\n====`,
      config: "INIT Init\nNEXT Next",
    });

  it.each([
    ["x' ~> []x", "Action used where only temporal formula or state predicate allowed"],
    ["[]x -+-> x'", "Action used where only temporal formula or state predicate allowed"],
    ["<>(x')", "<> followed by action not of form <<A>>_v"],
    ["[](x')", "[] followed by action not of form [A]_v"],
    ["\\A i \\in {}, j \\in x' : []x", "Action-level bound of quantified temporal formula"],
    ["x' /\\ []x", "\\land has both temporal formula and action as arguments"],
    ["(x')'", "Level error in applying operator '"],
    ["ENABLED []x", "Level error in applying operator ENABLED"],
    ["{x'} \\cup [](x = 1)", "Level error in applying operator \\union:"],
    ["x' # []x", "Level error in applying operator /=:"],
  ])("rejects %s", async (definition, message) => {
    await expect(checkDefinition(definition)).rejects.toThrow(message);
  });

  it.each([
    ["[x' EXCEPT ![1] = @']", [["line 3, col 24 to line 3, col 25", "'"]]],
    ["[x EXCEPT ![1] = x', ![2] = @']", [["line 3, col 34 to line 3, col 35", "'"]]],
    [
      "[[](x = 1) EXCEPT ![1] = ENABLED @]",
      [
        ["line 3, col 31 to line 3, col 39", "ENABLED"],
        ["line 3, col 6 to line 3, col 40", "$Except"],
      ],
    ],
  ])(
    "levels @ in %s at its function and the updates before it, as SANY does",
    async (definition, errors) => {
      await expect(checkDefinition(definition)).rejects.toThrow(
        createSanyError(
          errors.map((error) => ({
            location: `${error[0]} of module M`,
            message: `Level error in applying operator ${error[1]}:\nThe level of argument 1 exceeds the maximum level allowed by the operator.`,
          })),
        ),
      );
    },
  );

  const getSectionSpec = (invariant: string) =>
    check({
      source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nRECURSIVE R(_)\nX(i) == LET RECURSIVE Q(_)\n            Q(k) == IF k = 0 THEN i ELSE Q(k - 1)\n        IN R(1)\nR(n) == IF n = 0 THEN 0 ELSE R(n - 1)\nG(i) == R(1)\nInv == ${invariant}(x') = 0\nInit == x = 0\nNext == x' = x\n====`,
      config: "INIT Init\nNEXT Next\nINVARIANT Inv",
    });

  it("weighs a formal that a recursive section's member names on its own definition, as TLC does", async () => {
    await expect(getSectionSpec("X")).rejects.toThrow(
      "The invariant Inv is not a state predicate (one with no primes or temporal operators).",
    );
  });

  it("weighs no formal of the same name that a recursive section's member can't name, as TLC does", async () => {
    expect((await getSectionSpec("G")).status).toBe("success");
  });

  const checkReplaced = (invariant: string, constant: string) =>
    check({
      source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nMoved == x' > x\nStill == x >= 0\nLater(y) == y' > y\nApplied(Op(_)) == Op(x)\nKept(Op(_)) == x >= 0\nOuter == Moved\nCounted(a) == IF x' > x THEN a ELSE 0\nInit == x = 0\nNext == x < 2 /\\ x' = x + 1\nInv == ${invariant}\n====`,
      config: `INIT Init\nNEXT Next\nINVARIANT Inv\nCONSTANT ${constant}\nCHECK_DEADLOCK FALSE`,
    });

  it.each([
    ["Moved", "Moved <- Still"],
    ["Outer", "Moved <- Still"],
    ["Applied(Later)", "Applied <- Kept"],
    ["Moved /\\ x >= 0", "Moved = TRUE"],
    ["Counted(1) + x >= 3", "Counted(1) = 3"],
  ])("levels the source of %s under CONSTANT %s, as TLC does", async (invariant, constant) => {
    await expect(checkReplaced(invariant, constant)).rejects.toThrow(
      "The invariant Inv is not a state predicate (one with no primes or temporal operators).",
    );
  });

  it.each([
    ["Moved", "Moved = TRUE"],
    ["x < 2 => ENABLED Next", "Moved <- Still"],
  ])("accepts %s under CONSTANT %s, as TLC does", async (invariant, constant) => {
    expect(await checkReplaced(invariant, constant)).toMatchObject({
      status: "success",
      distinctStates: 3,
    });
  });

  it.each([
    [
      "the module",
      "RECURSIVE Sum(_), Stay(_)\nSum(n) == IF n = 0 THEN 0 ELSE Sum(n - 1)\nStay(n) == IF n = 0 THEN x' = x ELSE Stay(n - 1)\nInv == Sum(x) = 0",
    ],
    [
      "a LET",
      "Inv == LET RECURSIVE Sum(_), Stay(_)\n           Sum(n) == IF n = 0 THEN 0 ELSE Sum(n - 1)\n           Stay(n) == IF n = 0 THEN x' = x ELSE Stay(n - 1)\n       IN Sum(x) = 0",
    ],
  ])(
    "gives an operator the level of an action in its recursive section of %s, as TLC does",
    async (_place, definitions) => {
      await expect(
        check({
          source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nNext == x < 2 /\\ x' = x + 1\n${definitions}\n====`,
          config: "INIT Init\nNEXT Next\nINVARIANT Inv\nCHECK_DEADLOCK FALSE",
        }),
      ).rejects.toThrow(
        "The invariant Inv is not a state predicate (one with no primes or temporal operators).",
      );
    },
  );

  it("levels a tuple of half a million elements", async () => {
    const result = await checkDefinition(
      `<<${Array.from({ length: 500_000 }, () => "1").join(", ")}>>`,
    );
    expect(result.status).toBe("success");
  });

  it("levels an EXCEPT with 60,000 updates in linear time", async () => {
    expect(
      (
        await checkDefinition(
          `[x EXCEPT ${Array.from({ length: 60_000 }, () => "![1] = 1").join(", ")}]`,
        )
      ).status,
    ).toBe("success");
  });

  it("leaves the updates after @ out of its level and parameters, as SANY does", async () => {
    expect((await checkDefinition("[x EXCEPT ![1] = @', ![2] = x']")).status).toBe("success");
    expect(
      (
        await check({
          source:
            "---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nF(a) == [x EXCEPT ![2] = ENABLED (@ = x'), ![a] = 1]\n---- MODULE Other ----\nCONSTANT Op(_)\n====\nINSTANCE Other WITH Op <- F\nInit == x = 0\nNext == x' = x\n====",
          config: "INIT Init\nNEXT Next",
        })
      ).status,
    ).toBe("success");
  });

  it("checks the range shared by bounded variables once, for the first", async () => {
    await expect(checkDefinition("\\E v, w \\in [](x = 1) : TRUE")).rejects.toThrow(
      createSanyError([
        {
          location: "line 3, col 6 to line 3, col 33 of module M",
          message:
            "Level error in applying operator $BoundedExists:\nThe level of the range for the bounded variable line 3, col 9 to line 3, col 9 of module M \nexceeds the maximum level allowed by the operator.",
        },
      ]),
    );
  });

  it.each([
    ["f[y \\in []TRUE] == 1", "line 3, col 1 to line 3, col 20", "$NonRecursiveFcnSpec", 3],
    ["f[y \\in []TRUE] == f[y]", "line 3, col 1 to line 3, col 23", "$RecursiveFcnSpec", 3],
    [
      "F == LET f[y \\in []TRUE] == 1 IN f",
      "line 3, col 10 to line 3, col 29",
      "$NonRecursiveFcnSpec",
      12,
    ],
    ["F == [y \\in []TRUE |-> 1]", "line 3, col 6 to line 3, col 25", "$FcnConstructor", 7],
  ])(
    "names SANY's operator for the level of the domain in %j",
    async (source, location, name, column) => {
      await expect(
        check({
          source: `---- MODULE M ----\nVARIABLE x\n${source}\nInit == x = 0\nNext == x' = x\n====`,
          config: "INIT Init\nNEXT Next",
        }),
      ).rejects.toThrow(
        createSanyError([
          {
            location: `${location} of module M`,
            message: `Level error in applying operator ${name}:\nThe level of the range for the bounded variable line 3, col ${column} to line 3, col ${column} of module M \nexceeds the maximum level allowed by the operator.`,
          },
        ]),
      );
    },
  );

  it("checks a shared range once after resolving a selection in it", async () => {
    await expect(
      check({
        source:
          "---- MODULE M ----\nVARIABLE x\nT == [](x = 1) /\\ TRUE\nF == \\E v, w \\in T!1 : TRUE\nInit == x = 0\nNext == x' = x\n====",
        config: "INIT Init\nNEXT Next",
      }),
    ).rejects.toThrow(
      createSanyError([
        {
          location: "line 4, col 6 to line 4, col 27 of module M",
          message:
            "Level error in applying operator $BoundedExists:\nThe level of the range for the bounded variable line 4, col 9 to line 4, col 9 of module M \nexceeds the maximum level allowed by the operator.",
        },
      ]),
    );
  });

  it.each([
    [
      "another definition",
      "G == (x' = 2) /\\ []x /\\ TRUE\nH == LET J == INSTANCE Naturals IN J!+(1, 2)",
    ],
    [
      "the same definition",
      "G == (x' = 2) /\\ []x /\\ LET J == INSTANCE Naturals IN J!+(1, 2) = 3",
    ],
  ])(
    "locates a parenthesized operand at its parenthesis when %s has a LET INSTANCE",
    async (_value, definitions) => {
      await expect(
        check({
          source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\n${definitions}\n====`,
          config: "",
        }),
      ).rejects.toThrow(
        createSanyError([
          {
            location: "line 4, col 6 to line 4, col 20 of module M",
            message: "\\land has both temporal formula and action as arguments.",
          },
        ]),
      );
    },
  );

  it("checks the level of an operator argument against its parameter", async () => {
    await expect(
      check({
        source:
          "---- MODULE M ----\nVARIABLE x\nHiC(G(_)) == G(1) = 1\nF == {HiC(LAMBDA p : [](x = p)) : v \\in {1}}\nInit == x = 0\nNext == x' = x\n====",
        config: "INIT Init\nNEXT Next",
      }),
    ).rejects.toThrow(
      createSanyError([
        {
          location: "line 4, col 7 to line 4, col 31 of module M",
          message:
            "Level error in applying operator HiC:\nThe level of argument 1 exceeds the maximum level allowed by the operator.",
        },
      ]),
    );
  });

  it("checks an operator argument against the levels the operator applies it to", async () => {
    await expect(
      check({
        source:
          "---- MODULE M ----\nVARIABLE x\nPr(p) == p'\nAp(F(_), a) == F(a)\nAp2(F(_, _), a, b) == F(a, b)\nOnPrime(F(_)) == F(x')\nOnBox2(F(_, _)) == F([](x = 1), 1)\nTwice(F(_), a) == F(F(a))\nA == Ap(Pr, x')\nB == OnPrime(Pr)\nC == Twice(LAMBDA q : q' = q, x)\nD == Ap(Pr, x)\nE == OnBox2(\\cup)\nG == Ap2(\\cup, [](x = 1), 1)\nInit == x = 0\nNext == x' = x\n====",
        config: "INIT Init\nNEXT Next",
      }),
    ).rejects.toThrow(
      createSanyError(
        [
          [
            "line 9, col 6 to line 9, col 15",
            "Level error in applying operator Ap:\nThe level of argument 2 exceeds the maximum level allowed by the operator.",
          ],
          [
            "line 10, col 6 to line 10, col 16",
            "Level error in applying operator OnPrime:\nThe permitted level of argument 1 of the operator argument 1 \nmust be at least 2.",
          ],
          [
            "line 11, col 6 to line 11, col 32",
            "Level error in applying operator Twice:\nThe level of argument 1 exceeds the maximum level allowed by the operator.",
          ],
          [
            "line 13, col 6 to line 13, col 17",
            "Level error in applying operator OnBox2:\nThe permitted level of argument 1 of the operator argument 1 \nmust be at least 3.",
          ],
          [
            "line 14, col 6 to line 14, col 28",
            "Level error in applying operator Ap2:\nThe level of argument 2 exceeds the maximum level allowed by the operator.",
          ],
        ].map((error) => ({ location: `${error[0]} of module M`, message: error[1] })),
      ),
    );
  });

  it.each([
    [
      "a constant module",
      "CONSTANT Op(_), k\nK == Op(k)",
      "I == INSTANCE Inner WITH Op <- LAMBDA p : 1, k <- x'\nU == [](I!K)\nW == LET L == INSTANCE Inner WITH Op <- LAMBDA p : 1, k <- x' IN [](L!K)\nJ == INSTANCE Inner WITH Op <- LAMBDA p : 1, k <- (x')'",
      [
        ["line 8, col 6 to line 8, col 12", "[] followed by action not of form [A]_v."],
        ["line 9, col 66 to line 9, col 72", "[] followed by action not of form [A]_v."],
        [
          "line 10, col 51 to line 10, col 55",
          "Level error in applying operator ':\nThe level of argument 1 exceeds the maximum level allowed by the operator.",
        ],
      ],
    ],
    [
      "a module with variables",
      "CONSTANT Op(_), k\nVARIABLE z\nK == Op(k)",
      "Eq(p) == p = 1\nI == INSTANCE Inner WITH Op <- Eq, k <- [](x = 1), z <- x\nU == I!K\nJ == INSTANCE Inner WITH Op <- Eq, k <- (x')', z <- x",
      [
        [
          "line 11, col 41 to line 11, col 45",
          "Level error in applying operator ':\nThe level of argument 1 exceeds the maximum level allowed by the operator.",
        ],
        [
          "line 9, col 1 to line 9, col 57",
          "Level error in instantiating module 'Inner':\nThe level of the expression or operator substituted for 'k' \nmust be at most 0.",
        ],
        [
          "line 9, col 1 to line 9, col 57",
          "Level error when instantiating module 'Inner':\nThe level of the argument 0 of the operator Op' \nmust be at most 2.",
        ],
      ],
    ],
  ])(
    "levels the definitions of an instance of %s through its substitutes like SANY",
    async (_value, inner, definitions, errors) => {
      await expect(
        check({
          source: `---- MODULE M ----\nVARIABLE x\n---- MODULE Inner ----\n${inner}\n====\n${definitions}\nInit == x = 0\nNext == x' = x\n====`,
          config: "INIT Init\nNEXT Next",
        }),
      ).rejects.toThrow(
        createSanyError(
          errors.map((error) => ({ location: `${error[0]} of module M`, message: error[1] })),
        ),
      );
    },
  );

  it("checks a LET instance with the LET, after its body, like SANY", async () => {
    await expect(
      check({
        source:
          "---- MODULE M ----\nVARIABLE x\n---- MODULE Inner ----\nCONSTANT k\nVARIABLE z\nK == k\n====\nI == INSTANCE Inner WITH k <- x, z <- x\nD == LET L == INSTANCE Inner WITH k <- x, z <- x IN [](x')\nE == [](x')\nInit == x = 0\nNext == x' = x\n====",
        config: "INIT Init\nNEXT Next",
      }),
    ).rejects.toThrow(
      createSanyError(
        [
          ["line 9, col 53 to line 9, col 58", "[] followed by action not of form [A]_v."],
          [
            "line 9, col 10 to line 9, col 48",
            "Level error in instantiating module 'Inner':\nThe level of the expression or operator substituted for 'k' \nmust be at most 0.",
          ],
          ["line 10, col 6 to line 10, col 11", "[] followed by action not of form [A]_v."],
          [
            "line 8, col 1 to line 8, col 39",
            "Level error in instantiating module 'Inner':\nThe level of the expression or operator substituted for 'k' \nmust be at most 0.",
          ],
        ].map((error) => ({ location: `${error[0]} of module M`, message: error[1] })),
      ),
    );
  });

  it.each([
    "INSTANCE Q WITH c <- k, w <- k",
    "N == INSTANCE Q WITH c <- k, w <- k",
    "LOCAL INSTANCE Q WITH c <- k, w <- k",
    "N(p) == INSTANCE Q WITH c <- {k}, w <- p",
  ])("constrains a module by its instance %s, as SANY does", async (instance) => {
    await expect(
      check({
        source: `---- MODULE M ----\nVARIABLE x\n---- MODULE Q ----\nCONSTANT c\nVARIABLE w\nA == c\n====\n---- MODULE L ----\nCONSTANT k\n${instance}\n====\nI == INSTANCE L WITH k <- x\nInit == x = 0\nNext == x' = x\n====`,
        config: "INIT Init\nNEXT Next",
      }),
    ).rejects.toThrow(
      createSanyError([
        {
          location: "line 12, col 1 to line 12, col 27 of module M",
          message:
            "Level error in instantiating module 'L':\nThe level of the expression or operator substituted for 'k' \nmust be at most 0.",
        },
      ]),
    );
  });

  it.each([
    "INSTANCE Q WITH c <- D(k)!1, w <- 1",
    "N == INSTANCE Q WITH c <- D(k)!1, w <- 1",
    "LOCAL INSTANCE Q WITH c <- D(k)!1, w <- 1",
    "N(p) == INSTANCE Q WITH c <- D(k)!1, w <- p",
  ])(
    "constrains a module by its instance %s through the selected subexpression, as SANY does",
    async (instance) => {
      await expect(
        check({
          source: `---- MODULE M ----\nVARIABLE x\n---- MODULE Q ----\nCONSTANT c\nVARIABLE w\nA == c\n====\n---- MODULE L ----\nCONSTANT k\nD(a) == {a}\n${instance}\n====\nI == INSTANCE L WITH k <- x\nInit == x = 0\nNext == x' = x\n====`,
          config: "INIT Init\nNEXT Next",
        }),
      ).rejects.toThrow(
        createSanyError([
          {
            location: "line 13, col 1 to line 13, col 27 of module M",
            message:
              "Level error in instantiating module 'L':\nThe level of the expression or operator substituted for 'k' \nmust be at most 0.",
          },
        ]),
      );
    },
  );

  const getInstanceError = (line: number, end: number, maximum: number) => ({
    location: `line ${line}, col 1 to line ${line}, col ${end} of module M`,
    message: `Level error in instantiating module 'L':\nThe level of the expression or operator substituted for 'k' \nmust be at most ${maximum}.`,
  });

  it.each([
    [
      "a theorem",
      "",
      "THEOREM k' = k",
      [
        [12, 28, 0],
        [13, 29, 0],
        [14, 36, 0],
      ],
    ],
    [
      "a proof step",
      "",
      "THEOREM TRUE\n<1>1. k' = k\n  OBVIOUS\n<1> QED",
      [
        [15, 28, 0],
        [16, 29, 0],
        [17, 36, 0],
      ],
    ],
    [
      "a BY proof",
      "",
      "THEOREM TRUE\nBY k' = k",
      [
        [13, 28, 0],
        [14, 29, 0],
        [15, 36, 0],
      ],
    ],
    [
      "a proof's DEFINE",
      "",
      "THEOREM TRUE\n<1> DEFINE G == k'\n<1> QED",
      [
        [14, 28, 0],
        [15, 29, 0],
        [16, 36, 0],
      ],
    ],
    [
      "a proof's INSTANCE",
      "",
      "THEOREM TRUE\n<1> INSTANCE Q WITH c <- k, w <- k\n<1> QED",
      [
        [14, 28, 0],
        [15, 29, 0],
        [16, 36, 0],
      ],
    ],
    [
      "a proof's named INSTANCE",
      "",
      "THEOREM TRUE\n<1> N == INSTANCE Q WITH c <- k, w <- k\n<1> QED",
      [
        [14, 28, 0],
        [15, 29, 0],
        [16, 36, 0],
      ],
    ],
    ["a WITNESS", "", "THEOREM TRUE\n<1>1. WITNESS k \\in {1}\n<1> QED", [[16, 36, 2]]],
    [
      "an ASSUME/PROVE step",
      "",
      "THEOREM TRUE\n<1>1. ASSUME NEW z PROVE z = k\n  OBVIOUS\n<1> QED",
      [[17, 36, 2]],
    ],
    [
      "a USE",
      "",
      "USE k' = k",
      [
        [13, 29, 1],
        [14, 36, 1],
      ],
    ],
    [
      "an extended theorem",
      "THEOREM k' = k",
      "",
      [
        [15, 28, 0],
        [16, 29, 0],
        [17, 36, 0],
      ],
    ],
    [
      "an extended USE",
      "USE k' = k",
      "",
      [
        [16, 29, 1],
        [17, 36, 1],
      ],
    ],
    [
      "an extended INSTANCE",
      "INSTANCE Q WITH c <- k, w <- k",
      "",
      [
        [15, 28, 0],
        [16, 29, 0],
        [17, 36, 0],
      ],
    ],
    [
      "an extended proof",
      "THEOREM TRUE\n<1>1. k' = k\n  OBVIOUS\n<1> QED",
      "",
      [
        [18, 28, 0],
        [19, 29, 0],
        [20, 36, 0],
      ],
    ],
  ])("constrains a module by %s, as SANY does", async (_value, extended, body, errors) => {
    const modules = extended
      ? `---- MODULE L0 ----\nCONSTANT k\n${extended}\n====\n---- MODULE L ----\nEXTENDS L0\n====`
      : `---- MODULE L ----\nCONSTANT k\n${body}\n====`;
    await expect(
      check({
        source: `---- MODULE M ----\nVARIABLE x\n---- MODULE Q ----\nCONSTANT c\nVARIABLE w\nA == c\n====\n${modules}\nI1 == INSTANCE L WITH k <- x\nI2 == INSTANCE L WITH k <- x'\nI3 == INSTANCE L WITH k <- [](x = 1)\nInit == x = 0\nNext == x' = x\n====`,
        config: "INIT Init\nNEXT Next",
      }),
    ).rejects.toThrow(
      createSanyError(errors.map((error) => getInstanceError(error[0], error[1], error[2]))),
    );
  });

  it.each([
    ["a LOCAL INSTANCE", "LOCAL INSTANCE L0", 11],
    ["a parameterized INSTANCE", "N(p) == INSTANCE L0", 11],
    ["a proof's INSTANCE", "THEOREM TRUE\n<1> INSTANCE L0\n<1> QED", 13],
    ["a proof's DEFINE", "THEOREM TRUE\n<1> DEFINE N == INSTANCE L0\n<1> QED", 13],
  ])(
    "constrains a module through the implicit substitutes of %s, as SANY does",
    async (_value, body, line) => {
      await expect(
        check({
          source: `---- MODULE M ----\nVARIABLE x\n---- MODULE L0 ----\nCONSTANT k\nTHEOREM k' = k\n====\n---- MODULE L ----\nCONSTANT k\n${body}\n====\nI1 == INSTANCE L WITH k <- x\nI2 == INSTANCE L WITH k <- x'\nI3 == INSTANCE L WITH k <- [](x = 1)\nInit == x = 0\nNext == x' = x\n====`,
          config: "INIT Init\nNEXT Next",
        }),
      ).rejects.toThrow(
        createSanyError([
          getInstanceError(line, 28, 0),
          getInstanceError(line + 1, 29, 0),
          getInstanceError(line + 2, 36, 0),
        ]),
      );
    },
  );

  it("constrains a module by a named assumption but keeps it constant, as SANY does", async () => {
    await expect(
      check({
        source:
          "---- MODULE M ----\nVARIABLE x\n---- MODULE L ----\nCONSTANT k\nAXIOM X == k' = k\n====\nI1 == INSTANCE L WITH k <- x\nI2 == INSTANCE L WITH k <- x'\nI3 == INSTANCE L WITH k <- [](x = 1)\nInit == x = 0\nNext == x' = x\n====",
        config: "INIT Init\nNEXT Next",
      }),
    ).rejects.toThrow(
      createSanyError([
        {
          location: "line 5, col 1 to line 5, col 17 of module M",
          message:
            "Level error: assumptions must be level 0 (Constant), \nbut this one has level 2.",
        },
        getInstanceError(8, 29, 1),
        getInstanceError(9, 36, 1),
      ]),
    );
  });

  it("keeps an instance from substituting a temporal formula for a constant an assumption mentions, which SANY allows", async () => {
    await expect(
      check({
        source:
          "---- MODULE M ----\nVARIABLE x\n---- MODULE L ----\nCONSTANT k\nASSUME k /\\ TRUE\n====\nI == INSTANCE L WITH k <- [](x = 1)\nInit == x = 0\nNext == x' = x\n====",
        config: "INIT Init\nNEXT Next",
      }),
    ).rejects.toThrow(createSanyError([getInstanceError(7, 35, 2)]));
  });

  it("constrains a module by the theorems of a LET instance in an ASSUME/PROVE, as SANY does", async () => {
    await expect(
      check({
        source:
          "---- MODULE M ----\nVARIABLE x\n---- MODULE In ----\nCONSTANT c\nVARIABLE v\nTHEOREM T == v \\in {c}\n====\n---- MODULE L ----\nCONSTANT k\nVARIABLE w\nTHEOREM ASSUME LET K == INSTANCE In WITH c <- w, v <- k IN TRUE PROVE TRUE\n====\nI == INSTANCE L WITH k <- x, w <- x\nInit == x = 0\nNext == x' = x\n====",
        config: "INIT Init\nNEXT Next",
      }),
    ).rejects.toThrow(
      createSanyError(
        [
          ["line 11, col 20 to line 11, col 55", "In", "c"],
          ["line 13, col 1 to line 13, col 35", "L", "k"],
          ["line 13, col 1 to line 13, col 35", "L", "w"],
        ].map((error) => ({
          location: `${error[0]} of module M`,
          message: `Level error in instantiating module '${error[1]}':\nThe level of the expression or operator substituted for '${error[2]}' \nmust be at most 0.`,
        })),
      ),
    );
  });

  it.each([
    [
      "with a definition",
      "B == c\n",
      [
        "line 10, col 17 to line 10, col 21",
        "line 11, col 45 to line 11, col 49",
        "line 12, col 17 to line 12, col 21",
      ],
      "line 11, col 11 to line 11, col 49",
    ],
    [
      "without definitions",
      "",
      [
        "line 9, col 17 to line 9, col 21",
        "line 11, col 17 to line 11, col 21",
        "line 10, col 45 to line 10, col 49",
      ],
      "line 10, col 11 to line 10, col 49",
    ],
  ])(
    "reports the substitute errors of a proof's LET instance of a module %s where SANY does",
    async (_value, definitions, primes, instance) => {
      await expect(
        check({
          source: `---- MODULE M ----\nVARIABLE x\n---- MODULE P ----\nCONSTANT c\nVARIABLE v\n${definitions}====\nN == INSTANCE P WITH c <- 1, v <- x\nTHEOREM TRUE\n<1>1. LET D1 == (x')'\n          K == INSTANCE P WITH c <- x, v <- (x')'\n          D2 == (x')'\n      IN TRUE\n  OBVIOUS\n<1> QED\nInit == x = 0\nNext == x' = x\n====`,
          config: "INIT Init\nNEXT Next",
        }),
      ).rejects.toThrow(
        createSanyError([
          ...primes.map((location) => ({
            location: `${location} of module M`,
            message:
              "Level error in applying operator ':\nThe level of argument 1 exceeds the maximum level allowed by the operator.",
          })),
          {
            location: `${instance} of module M`,
            message:
              "Level error in instantiating module 'P':\nThe level of the expression or operator substituted for 'c' \nmust be at most 0.",
          },
        ]),
      );
    },
  );

  const getLetInstanceErrors = (errors: string[][]) =>
    errors.flatMap((error) => [
      {
        location: `${error[0]} of module M`,
        message: `Level error in applying operator ${error[1]}:\nThe permitted level of argument 1 of the operator argument 1 \nmust be at least 2.`,
      },
      {
        location: `${error[0]} of module M`,
        message:
          "Error in instantiating module 'Inner':\n A non-Leibniz operator substituted for 'Op'.",
      },
    ]);

  it("levels a LET instance's definitions through an operator parameter it substitutes like SANY, and rejects the non-Leibniz operator passed for it", async () => {
    await expect(
      check({
        source:
          "---- MODULE M ----\nVARIABLE x\n---- MODULE Inner ----\nCONSTANT Op(_), k\nK == Op(k)\n====\nPr(p) == p'\nI == INSTANCE Inner WITH Op <- LAMBDA p : p, k <- 1\nU == LET L(G(_)) == INSTANCE Inner WITH Op <- G, k <- x' IN L(Pr)!K\nW(G(_)) == LET L == INSTANCE Inner WITH Op <- G, k <- x' IN L!K\nV == W(Pr)\nInit == x = 0\nNext == x' = x\n====",
        config: "INIT Init\nNEXT Next",
      }),
    ).rejects.toThrow(
      createSanyError(
        getLetInstanceErrors([
          ["line 9, col 61 to line 9, col 67", "L!K"],
          ["line 11, col 6 to line 11, col 10", "W"],
        ]),
      ),
    );
  });

  it.each([
    [
      "U == LET L(Op(_)) == INSTANCE Inner WITH k <- x' IN L(Pr)!K\nW(Op(_)) == LET L == INSTANCE Inner WITH k <- x' IN L!K\nV == W(Pr)",
      [
        ["line 9, col 53 to line 9, col 59", "L!K"],
        ["line 11, col 6 to line 11, col 10", "W"],
      ],
    ],
    [
      "W(Op(_)) == LET k == x' IN LET L == INSTANCE Inner IN L!K\nV == W(Pr)",
      [["line 10, col 6 to line 10, col 10", "W"]],
    ],
  ])(
    "levels a LET instance's definitions through an operator parameter it substitutes implicitly in %j like SANY, and rejects the non-Leibniz operator passed for it",
    async (definitions, errors) => {
      await expect(
        check({
          source: `---- MODULE M ----\nVARIABLE x\n---- MODULE Inner ----\nCONSTANT Op(_), k\nK == Op(k)\n====\nPr(p) == p'\nI == INSTANCE Inner WITH Op <- LAMBDA p : p, k <- 1\n${definitions}\nInit == x = 0\nNext == x' = x\n====`,
          config: "INIT Init\nNEXT Next",
        }),
      ).rejects.toThrow(createSanyError(getLetInstanceErrors(errors)));
    },
  );

  it("rejects an argument above the level that the operator parameter it reaches through a definition permits, where SANY drops the constraint", async () => {
    await expect(
      check({
        source:
          "---- MODULE M ----\nVARIABLE x\nPr(p) == p'\nW(Op(_)) == LET D(p) == Op(p) IN D(x')\nV == W(Pr)\nInit == x = 0\nNext == x' = x\n====",
        config: "INIT Init\nNEXT Next",
      }),
    ).rejects.toThrow(
      createSanyError([
        {
          location: "line 5, col 6 to line 5, col 10 of module M",
          message:
            "Level error in applying operator W:\nThe permitted level of argument 1 of the operator argument 1 \nmust be at least 2.",
        },
      ]),
    );
  });

  it("rejects each non-Leibniz operator TLC's Test212 substitutes, as SANY does", async () => {
    const modules = new Map([
      ["test212a", "---- MODULE test212a ----\nCONSTANT Op(_) , Op2(_,_)\n===="],
      [
        "test212b",
        "---- MODULE test212b ----\nVARIABLE y\nNoArg == y'\nLeibniz(a4) == <<a4, y>>\nLeibniz2(a44, a45) == <<a44, a45, y>>\nNonLeibniz(a5) == ENABLED a5\nNonLeibniz2(a6, a7) == {a6', a7}\n====",
      ],
    ]);
    await expect(
      check({
        source:
          "--------------------------- MODULE test212 --------------------------\n\\* Test of Leibniz checking\n\\*   Uses the fact that you can't substitute a non-Leibniz operator\n\\*   for a constant operator.\nVARIABLE x\n\nLeibniz(a2) == {a2 , x'}\nNonLeibniz2(a, b) == <<a, b'>>\nL ==  INSTANCE test212b WITH y <- x\n\nNonLeibniz(a1) == a1'\nLeibniz2(a, b) == <<a, b, x'>>\n\nI(a) == INSTANCE test212b WITH y <- a\nLL == INSTANCE test212b WITH y <- ENABLED (x'=x)\nNonL(a) ==INSTANCE test212b WITH y <- ENABLED a\n\n\\* Legal\nL1 == INSTANCE test212a WITH Op <- Leibniz, Op2 <- Leibniz2\nL2 == INSTANCE test212a WITH Op <- LAMBDA a : I(a)!Leibniz(1), \n                             Op2 <- Leibniz2\nL3 == INSTANCE test212a WITH Op <- Leibniz, Op2 <- I!Leibniz\nL4 == INSTANCE test212a WITH Op <- Leibniz, Op2 <- LL!Leibniz2\nL5 == INSTANCE test212a WITH Op <- LL!Leibniz, Op2 <- Leibniz2\n\n\\* Illegal\nI1 == INSTANCE test212a WITH Op <- Leibniz, Op2 <- NonLeibniz2\nI2 == INSTANCE test212a WITH Op <- NonLeibniz, Op2 <- Leibniz2\nI3 == INSTANCE test212a WITH Op <- NonL!NoArg, Op2 <- Leibniz2\nI4 == INSTANCE test212a WITH Op <- Leibniz, Op2 <- L!NonLeibniz2\nI5 == INSTANCE test212a WITH Op <- Leibniz, Op2 <- NonL!Leibniz\nI6 == INSTANCE test212a WITH Op <- Leibniz, Op2 <- I!NonLeibniz\n==================================================================",
        config: "",
        loadModule: (name) => modules.get(name),
      }),
    ).rejects.toThrow(
      createSanyError(
        [
          ["27", "62", "Op2"],
          ["28", "62", "Op"],
          ["29", "62", "Op"],
          ["30", "64", "Op2"],
          ["31", "63", "Op2"],
          ["32", "63", "Op2"],
        ].map((entry) => ({
          location: `line ${entry[0]}, col 1 to line ${entry[0]}, col ${entry[1]} of module test212`,
          message: `Error in instantiating module 'test212a':\n A non-Leibniz operator substituted for '${entry[2]}'.`,
        })),
      ),
    );
  });

  it.each([
    [
      "a substitute for a parameter a LET body uses",
      "---- MODULE Inner ----\nCONSTANT c\nVARIABLE w\nD == LET L == 1 IN w\n====\n---- MODULE Other ----\nCONSTANT Op(_)\n====\nJ(q) == INSTANCE Inner WITH c <- 1, w <- ENABLED (x' = q)\nINSTANCE Other WITH Op <- J!D",
      "line 13, col 1 to line 13, col 29",
    ],
    [
      "a nested instance's copy",
      "---- MODULE Mid ----\nVARIABLE u\n---- MODULE Inner ----\nCONSTANT c\nVARIABLE w\nD == w\n====\nL == INSTANCE Inner WITH c <- 1, w <- u\n====\n---- MODULE Other ----\nCONSTANT Op(_)\n====\nJ(q) == INSTANCE Mid WITH u <- ENABLED (x' = q)\nINSTANCE Other WITH Op <- J!L!D",
      "line 17, col 1 to line 17, col 31",
    ],
    [
      "an operator argument it passes a parameter to",
      "H(Op(_), a) == Op(a)\nPr(a) == a'\nF(b) == H(Pr, b)\n---- MODULE Other ----\nCONSTANT Op(_)\n====\nINSTANCE Other WITH Op <- F",
      "line 10, col 1 to line 10, col 27",
    ],
    [
      "a LET under ENABLED",
      "F(a) == ENABLED (LET L == 1 IN x' = a)\n---- MODULE Other ----\nCONSTANT Op(_)\n====\nINSTANCE Other WITH Op <- F",
      "line 8, col 1 to line 8, col 27",
    ],
    [
      "a LAMBDA in a non-Leibniz argument",
      "H(Op(_)) == ENABLED Op(1)\nF(b) == H(LAMBDA a : x' = b /\\ a)\n---- MODULE Other ----\nCONSTANT Op(_)\n====\nINSTANCE Other WITH Op <- F",
      "line 9, col 1 to line 9, col 27",
    ],
    [
      "the parameters a recursive section shares",
      "---- MODULE Inner ----\nCONSTANT c\nVARIABLE w\nRECURSIVE A(_), B(_)\nA(n) == IF n = 0 THEN c ELSE A(n - 1)\nB(m) == IF m = 0 THEN 0 ELSE B(m - 1)\nH == ENABLED (B(1) = w')\n====\n---- MODULE Other ----\nCONSTANT Op(_)\n====\nI(q) == INSTANCE Inner WITH c <- q, w <- x\nINSTANCE Other WITH Op <- I!H",
      "line 16, col 1 to line 16, col 29",
    ],
    [
      "a non-recursive definition in a recursive section",
      "---- MODULE Inner ----\nCONSTANT c\nVARIABLE w\nRECURSIVE A(_)\nG == w\nA(n) == IF n = 0 THEN c ELSE A(n - 1)\nH == ENABLED (G' = w)\n====\n---- MODULE Other ----\nCONSTANT Op(_)\n====\nI(q) == INSTANCE Inner WITH c <- q, w <- x\nINSTANCE Other WITH Op <- I!H",
      "line 16, col 1 to line 16, col 29",
    ],
    [
      "@ in an EXCEPT",
      "F(a) == [a EXCEPT ![1] = ENABLED (@ = x')]\n---- MODULE Other ----\nCONSTANT Op(_)\n====\nINSTANCE Other WITH Op <- F",
      "line 8, col 1 to line 8, col 27",
    ],
    [
      "@ after an update",
      "F(a) == [x EXCEPT ![a] = 1, ![2] = ENABLED (@ = x')]\n---- MODULE Other ----\nCONSTANT Op(_)\n====\nINSTANCE Other WITH Op <- F",
      "line 8, col 1 to line 8, col 27",
    ],
    [
      "a LET's recursive section",
      "---- MODULE Other ----\nCONSTANT Op(_)\n====\nF(a) == ENABLED (LET RECURSIVE A(_), B(_)\n                     A(n) == IF n = 0 THEN a ELSE A(n - 1)\n                     B(m) == IF m = 0 THEN 0 ELSE B(m - 1)\n                 IN B(1) = x')\nINSTANCE Other WITH Op <- F",
      "line 11, col 1 to line 11, col 27",
    ],
  ])(
    "rejects a non-Leibniz operator substituted for an operator constant through %s, as SANY does",
    async (_title, body, location) => {
      await expect(
        check({
          source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\n${body}\nInit == x = 0\nNext == x' = x\n====`,
          config: "INIT Init\nNEXT Next",
        }),
      ).rejects.toThrow(
        createSanyError([
          {
            location: `${location} of module M`,
            message:
              "Error in instantiating module 'Other':\n A non-Leibniz operator substituted for 'Op'.",
          },
        ]),
      );
    },
  );

  it("names the builtin operator a level error applies like SANY", async () => {
    await expect(
      check({
        source:
          "---- MODULE M ----\nVARIABLE x\nA == x' /\\ []x\nB == x' \\equiv []x\nC ==\n  /\\ x'\n  /\\ []x\nD == {x', []x}\nE == \\E v \\in {[]x} : TRUE\nG == [x EXCEPT ![1] = []x]\nH == x[[]x, 1]\nI == {v \\in [](x = 1) : TRUE}\nInit == x = 0\nNext == x' = x\n====",
        config: "INIT Init\nNEXT Next",
      }),
    ).rejects.toThrow(
      createSanyError(
        [
          [
            "line 3, col 6 to line 3, col 14",
            "\\land has both temporal formula and action as arguments.",
          ],
          [
            "line 4, col 6 to line 4, col 18",
            "\\equiv has both temporal formula and action as arguments.",
          ],
          [
            "line 6, col 3 to line 7, col 8",
            "Conjunction list has both temporal formula and action as arguments.",
          ],
          [
            "line 8, col 6 to line 8, col 14",
            "Level error in applying operator $SetEnumerate:\nThe level of argument 2 exceeds the maximum level allowed by the operator.",
          ],
          [
            "line 9, col 15 to line 9, col 19",
            "Level error in applying operator $SetEnumerate:\nThe level of argument 1 exceeds the maximum level allowed by the operator.",
          ],
          [
            "line 10, col 6 to line 10, col 26",
            "Level error in applying operator $Except:\nThe level of argument 2 exceeds the maximum level allowed by the operator.",
          ],
          [
            "line 11, col 6 to line 11, col 14",
            "Level error in applying operator $Tuple:\nThe level of argument 1 exceeds the maximum level allowed by the operator.",
          ],
          [
            "line 12, col 6 to line 12, col 29",
            "Level error in applying operator $SubsetOf:\nThe level of the range for the bounded variable line 12, col 7 to line 12, col 7 of module M \nexceeds the maximum level allowed by the operator.",
          ],
        ].map((error) => ({ location: `${error[0]} of module M`, message: error[1] })),
      ),
    );
  });

  it("reports an EXCEPT path's level error at its update, before its value's, like SANY", async () => {
    const seqError =
      "Level error in applying operator $Seq:\nThe level of argument 1 exceeds the maximum level allowed by the operator.";
    const setError =
      "Level error in applying operator $SetEnumerate:\nThe level of argument 1 exceeds the maximum level allowed by the operator.";
    await expect(
      check({
        source:
          "---- MODULE M ----\nVARIABLE x\nf == [v \\in {1} |-> v]\nA == [f EXCEPT ![[]x] = {<>x}]\nB == [f EXCEPT !.a = 1, ![<>x][1] = {[]x}]\nE == [f EXCEPT ![1] = [f EXCEPT ![[]x] = 2]]\nInit == x = 0\nNext == x' = x\n====",
        config: "INIT Init\nNEXT Next",
      }),
    ).rejects.toThrow(
      createSanyError(
        [
          ["line 4, col 16 to line 4, col 29", seqError],
          ["line 4, col 25 to line 4, col 29", setError],
          ["line 5, col 25 to line 5, col 41", seqError],
          ["line 5, col 37 to line 5, col 41", setError],
          ["line 6, col 33 to line 6, col 42", seqError],
        ].map((error) => ({ location: `${error[0]} of module M`, message: error[1] })),
      ),
    );
  });

  it("locates the tuple of an EXCEPT path at the part of its update SANY picks", async () => {
    const tupleError =
      "Level error in applying operator $Tuple:\nThe level of argument 1 exceeds the maximum level allowed by the operator.";
    await expect(
      check({
        source:
          '---- MODULE M ----\nVARIABLE x\nf == [v \\in {1} |-> v]\nA == [f EXCEPT ![[]x, 1] = 1]\nB == [f EXCEPT ![1][[]x, 2] = 1]\nC == [f EXCEPT ![1][2][[]x, 3] = ((1))]\nD == [f EXCEPT !.a[[]x, 2] = 1]\nE == [f EXCEPT ![1][[]x, 2][3] = 1]\nG == [f EXCEPT ![[]x, 1][2] = 1, !["a"][<>x, 2] = 1 = 2]\nH == [f EXCEPT ![1][2][[]x, 3] = [f EXCEPT ![1][<>x, 2] = 3]]\nInit == x = 0\nNext == x\' = x\n====',
        config: "INIT Init\nNEXT Next",
      }),
    ).rejects.toThrow(
      createSanyError(
        [
          "line 4, col 17 to line 4, col 24",
          "line 5, col 29 to line 5, col 29",
          "line 6, col 34 to line 6, col 38",
          "line 7, col 28 to line 7, col 28",
          "line 8, col 28 to line 8, col 30",
          "line 9, col 17 to line 9, col 24",
          "line 9, col 49 to line 9, col 49",
          "line 10, col 34 to line 10, col 60",
          "line 10, col 57 to line 10, col 57",
        ].map((location) => ({ location: `${location} of module M`, message: tupleError })),
      ),
    );
  });

  it("locates the tuple of a late EXCEPT path component at the component, where SANY's Generator throws", async () => {
    await expect(
      check({
        source:
          "---- MODULE M ----\nVARIABLE x\nf == [v \\in {1} |-> v]\nA == [f EXCEPT ![1][2][3][[]x, 4] = 1]\nInit == x = 0\nNext == x' = x\n====",
        config: "INIT Init\nNEXT Next",
      }),
    ).rejects.toThrow(
      createSanyError([
        {
          location: "line 4, col 26 to line 4, col 33 of module M",
          message:
            "Level error in applying operator $Tuple:\nThe level of argument 1 exceeds the maximum level allowed by the operator.",
        },
      ]),
    );
  });

  it("reports every level error in a definition, assumption, or theorem but none for an argument with its own, like SANY", async () => {
    const setError =
      "Level error in applying operator $SetEnumerate:\nThe level of argument 1 exceeds the maximum level allowed by the operator.";
    await expect(
      check({
        source:
          "---- MODULE M ----\nVARIABLE x\nA == {[]x} \\cup {<>x}\nB == {A}\nL == LET P == {[]x} IN {<>x} \\cup P\nE == \\E v \\in {[]x} : {<>x} = v\nASSUME {[]x} = {<>x}\nTHEOREM ASSUME NEW e \\in {[]x}, NEW f \\in {<>x} PROVE TRUE\nInit == x = 0\nNext == x' = x\n====",
        config: "INIT Init\nNEXT Next",
      }),
    ).rejects.toThrow(
      createSanyError(
        [
          ["line 3, col 6 to line 3, col 10", setError],
          ["line 3, col 17 to line 3, col 21", setError],
          ["line 4, col 6 to line 4, col 8", setError],
          ["line 5, col 15 to line 5, col 19", setError],
          ["line 5, col 24 to line 5, col 28", setError],
          [
            "line 5, col 24 to line 5, col 35",
            "Level error in applying operator \\union:\nThe level of argument 2 exceeds the maximum level allowed by the operator.",
          ],
          ["line 6, col 23 to line 6, col 27", setError],
          ["line 6, col 15 to line 6, col 19", setError],
          ["line 7, col 8 to line 7, col 12", setError],
          ["line 7, col 16 to line 7, col 20", setError],
          [
            "line 7, col 1 to line 7, col 20",
            "Level error: assumptions must be level 0 (Constant), \nbut this one has level 3.",
          ],
          ["line 8, col 26 to line 8, col 30", setError],
          ["line 8, col 16 to line 8, col 30", "Level error:\nTemporal formula used as set."],
          ["line 8, col 43 to line 8, col 47", setError],
          ["line 8, col 33 to line 8, col 47", "Level error:\nTemporal formula used as set."],
        ].map((error) => ({ location: `${error[0]} of module M`, message: error[1] })),
      ),
    );
  });

  it("checks the levels of every module in a file, inner ones first, like SANY", async () => {
    const setError =
      "Level error in applying operator $SetEnumerate:\nThe level of argument 1 exceeds the maximum level allowed by the operator.";
    await expect(
      check({
        source:
          "---- MODULE M ----\nVARIABLE v\n---- MODULE Inner ----\nVARIABLE w\nA == {[]w}\n---- MODULE Deep ----\nVARIABLE u\nD == {[]u}\n====\nE == {<>w}\n====\n---- MODULE Other ----\nVARIABLE w\nO == {[]w}\n====\nI == INSTANCE Inner WITH w <- v\nC == {I!A}\nG == {[]v}\nInit == v = 0\nNext == v' = v\n====",
        config: "INIT Init\nNEXT Next",
      }),
    ).rejects.toThrow(
      createSanyError(
        [
          "line 8, col 6 to line 8, col 10",
          "line 5, col 6 to line 5, col 10",
          "line 10, col 6 to line 10, col 10",
          "line 14, col 6 to line 14, col 10",
          "line 17, col 6 to line 17, col 10",
          "line 18, col 6 to line 18, col 10",
        ].map((location) => ({ location: `${location} of module M`, message: setError })),
      ),
    );
  });

  it.each([
    [
      "---- MODULE M ----\nVARIABLE v\n---- MODULE Inner ----\nVARIABLE w\nA == {[]w}\n====\nRECURSIVE R(_)\nR(p) == {[]v} \\cup R(p)\nC == {<>v}\n====",
      [
        ["line 8, col 9 to line 8, col 13", "set"],
        ["line 8, col 9 to line 8, col 23", "union"],
        ["line 5, col 6 to line 5, col 10", "set"],
        ["line 9, col 6 to line 9, col 10", "set"],
      ],
    ],
    [
      "---- MODULE M ----\nVARIABLE x\nRECURSIVE R(_)\nR(p) == IF p' = 1 THEN TRUE ELSE R(p)\n====",
      [["line 4, col 1 to line 4, col 37", "Argument 1 of recursive operator R is primed"]],
    ],
    [
      "---- MODULE M ----\nVARIABLE x\nRECURSIVE R(_), S(_)\nS(p) == {[]x}\nR(p) == p' = 1 \\/ R(p)\n====",
      [
        ["line 5, col 1 to line 5, col 22", "Argument 1 of recursive operator R is primed"],
        ["line 4, col 9 to line 4, col 13", "set"],
        [
          "line 5, col 9 to line 5, col 22",
          "\\lor has both temporal formula and action as arguments.",
        ],
      ],
    ],
    [
      "---- MODULE M ----\nVARIABLE x\nRECURSIVE R(_), S(_)\nS(n) == R(n) \\/ x' = 1\nR(n) == S(n)\nASSUME R(1)\n====",
      [["line 6, col 1 to line 6, col 11", "assume 2"]],
    ],
    [
      "---- MODULE M ----\nVARIABLE x\nRECURSIVE R(_)\nX(p) == R(p)\nR(p) == {[]x} \\cup X(p)\nASSUME X(1)\n====",
      [
        ["line 5, col 9 to line 5, col 13", "set"],
        ["line 5, col 9 to line 5, col 23", "union"],
        ["line 6, col 1 to line 6, col 11", "assume 3"],
      ],
    ],
    [
      "---- MODULE M ----\nVARIABLE x\nB == {[]x}\nA == LET RECURSIVE F(_)\n         F(n) == {<>x} \\cup F(n)\n     IN F(1)\n====",
      [
        ["line 5, col 18 to line 5, col 22", "set"],
        ["line 5, col 18 to line 5, col 32", "union"],
        ["line 3, col 6 to line 3, col 10", "set"],
      ],
    ],
    [
      "---- MODULE M ----\nVARIABLE x\nRECURSIVE R(_)\nR(p) == LET RECURSIVE F(_)\n            F(n) == {[]x} \\cup F(n) \\cup R(n)\n        IN F(p)\nC == {<>x}\n====",
      [
        ["line 5, col 21 to line 5, col 25", "set"],
        ["line 5, col 21 to line 5, col 35", "union"],
        ["line 5, col 21 to line 5, col 45", "union"],
        ["line 7, col 6 to line 7, col 10", "set"],
      ],
    ],
    [
      "---- MODULE M ----\nVARIABLE x\nRECURSIVE R(_)\nR(m) == LET RECURSIVE S(_)\n            S(k) == IF k THEN 0 ELSE S(k)\n        IN (x' = S(m)') /\\ R(m)\n====",
      [
        ["line 4, col 1 to line 6, col 31", "Argument 1 of recursive operator R is primed"],
        ["line 6, col 18 to line 6, col 22", "prime"],
      ],
    ],
    [
      "---- MODULE M ----\nVARIABLE x\nRECURSIVE R(_)\nR(m) == LET RECURSIVE S(_)\n            S(k) == S(k')\n        IN S(m) \\cup R(m)\n====",
      [
        ["line 5, col 13 to line 5, col 25", "Argument 1 of recursive operator S is primed"],
        [
          "line 5, col 21 to line 5, col 25",
          "Level error in applying operator S:\nThe level of argument 1 exceeds the maximum level allowed by the operator.",
        ],
      ],
    ],
    [
      "---- MODULE M ----\nVARIABLE x\n---- MODULE Inner ----\nVARIABLE w\nRECURSIVE R(_), S(_)\nR(p) == S(p)\nS(p) == p' = 1 \\/ S(p)\n====\nC == {[]x}\n====",
      [
        ["line 7, col 1 to line 7, col 22", "Argument 1 of recursive operator S is primed"],
        ["line 6, col 1 to line 6, col 12", "Argument 1 of recursive operator R is primed"],
        ["line 9, col 6 to line 9, col 10", "set"],
      ],
    ],
    [
      "---- MODULE M ----\nVARIABLE x\nCONSTANT k\nRECURSIVE R(_), S(_)\nR(p) == k \\cup (LET L == {x'} IN L)\nS(p) == []x\n====",
      [["line 5, col 9 to line 5, col 35", "union"]],
    ],
    [
      "---- MODULE M ----\nVARIABLE x\nAp(F(_), a) == F(a)\nRECURSIVE R(_)\nR(n) == IF n THEN TRUE ELSE Ap(LAMBDA v : R(v), n')\nX == Ap(LAMBDA v : R(v), x')\n====",
      [
        ["line 5, col 1 to line 5, col 51", "Argument 1 of recursive operator R is primed"],
        ["line 6, col 6 to line 6, col 28", "argument 2"],
      ],
    ],
    [
      "---- MODULE M ----\nVARIABLE x\nAp(F(_), a) == F(a)\nRECURSIVE R(_), S(_)\nR(n) == IF n THEN TRUE ELSE S(n)\nS(n) == Ap(LAMBDA v : R(v), n')\n====",
      [["line 6, col 1 to line 6, col 31", "Argument 1 of recursive operator S is primed"]],
    ],
    [
      "---- MODULE M ----\nVARIABLE x\nA == []x\nRECURSIVE R(_)\nR(n) == IF n THEN {A!:} ELSE R(n)'\n====",
      [
        ["line 5, col 19 to line 5, col 23", "set"],
        ["line 5, col 1 to line 5, col 34", "Argument 1 of recursive operator R is primed"],
        ["line 5, col 30 to line 5, col 34", "prime"],
      ],
    ],
    [
      "---- MODULE M ----\nVARIABLE x\n---- MODULE Inner ----\nB == TRUE\n====\nI == INSTANCE Inner\nRECURSIVE R(_)\nR(n) == IF n THEN {[]x} ELSE I!B /\\ R(n)'\n====",
      [
        ["line 8, col 19 to line 8, col 23", "set"],
        ["line 8, col 1 to line 8, col 41", "Argument 1 of recursive operator R is primed"],
        ["line 8, col 37 to line 8, col 41", "prime"],
      ],
    ],
    [
      "---- MODULE M ----\nVARIABLE x\nA == []x\nASSUME LET RECURSIVE F(_)\n           F(n) == IF n THEN {A!:} ELSE F(n)'\n       IN F(TRUE)\n====",
      [
        ["line 5, col 30 to line 5, col 34", "set"],
        ["line 5, col 12 to line 5, col 45", "Argument 1 of recursive operator F is primed"],
        ["line 5, col 41 to line 5, col 45", "prime"],
        ["line 4, col 1 to line 6, col 17", "assume 3"],
      ],
    ],
    [
      "---- MODULE M ----\nVARIABLE x\nA == []x\nTHEOREM LET RECURSIVE F(_)\n            F(n) == IF n THEN {A!:} ELSE F(n)'\n        IN F(TRUE)\n====",
      [
        ["line 5, col 31 to line 5, col 35", "set"],
        ["line 5, col 13 to line 5, col 46", "Argument 1 of recursive operator F is primed"],
        ["line 5, col 42 to line 5, col 46", "prime"],
      ],
    ],
  ])("checks recursive sections first and twice like SANY: %j", async (source, errors) => {
    const messages: Record<string, string> = {
      set: "Level error in applying operator $SetEnumerate:\nThe level of argument 1 exceeds the maximum level allowed by the operator.",
      union:
        "Level error in applying operator \\union:\nThe level of argument 2 exceeds the maximum level allowed by the operator.",
      "assume 2":
        "Level error: assumptions must be level 0 (Constant), \nbut this one has level 2.",
      "assume 3":
        "Level error: assumptions must be level 0 (Constant), \nbut this one has level 3.",
      "argument 2":
        "Level error in applying operator Ap:\nThe level of argument 2 exceeds the maximum level allowed by the operator.",
      prime:
        "Level error in applying operator ':\nThe level of argument 1 exceeds the maximum level allowed by the operator.",
    };
    await expect(check({ source, config: "" })).rejects.toThrow(
      createSanyError(
        errors.map((error) => ({
          location: `${error[0]} of module M`,
          message: messages[error[1]] ?? error[1],
        })),
      ),
    );
  });

  describe("puts an instance's definitions in the recursive section open where the INSTANCE is written, like SANY", () => {
    const late =
      "---- MODULE N ----\nEXTENDS Naturals\nVARIABLE v\nRECURSIVE R(_)\nR(n) == IF n = 0 THEN TRUE ELSE R(n - 1)\nL(n) == TRUE\n====";
    const early = "---- MODULE N ----\nEXTENDS Naturals\nVARIABLE v\nL(n) == TRUE\n====";
    const checkWith = (inner: string, body: string) =>
      check({
        source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\n${body}\nInit == x = 0\nNext == x' = x\n====`,
        loadModule: (name) =>
          name === "N" ? inner : name === "P" ? "---- MODULE P ----\nH == TRUE\n====" : undefined,
        config: "INIT Init\nNEXT Next",
      });

    it.each([
      [
        late,
        "G == LET J == INSTANCE N WITH v <- x\n         RECURSIVE W(_)\n         W(k) == IF k = 0 THEN x' = x ELSE W(k - 1)\n     IN (J!L(0))' /\\ W(1)",
      ],
      [
        late,
        "G == LET J == INSTANCE N WITH v <- x\n         RECURSIVE W(_)\n         W(k) == IF k = 0 THEN (J!L(0))' ELSE W(k - 1)\n     IN W(1)",
      ],
      [
        late,
        "G == LET RECURSIVE W(_)\n\n         W(k) == IF k = 0 THEN x' = x ELSE W(k - 1)\n         J == INSTANCE N WITH v <- x\n     IN (J!L(0))' /\\ W(1)",
      ],
      [
        "---- MODULE N ----\nEXTENDS Naturals\nVARIABLE v\nRECURSIVE R(_)\nR(n) == IF n = 0 THEN TRUE ELSE R(n - 1)\nL(n) == LET RECURSIVE Q(_) Q(k) == IF k = 0 THEN TRUE ELSE Q(k - 1) IN Q(n)\n====",
        "G == LET J == INSTANCE N WITH v <- x\n         RECURSIVE W(_)\n         W(k) == IF k = 0 THEN (J!L(0))' ELSE W(k - 1)\n     IN W(1)",
      ],
    ])("keeps out a LET instance written outside it: %#", async (inner, body) => {
      expect((await checkWith(inner, body)).status).toBe("success");
    });

    it.each([
      [
        "RECURSIVE W(_)\nJ == INSTANCE N WITH v <- x\nW(k) == IF k = 0 THEN x' = x ELSE W(k - 1)\nG == (J!L(0))'",
        "line 7, col 6 to line 7, col 14",
      ],
      [
        "RECURSIVE W(_)\nINSTANCE N WITH v <- x\nW(k) == IF k = 0 THEN x' = x ELSE W(k - 1)\nG == (L(0))'",
        "line 7, col 6 to line 7, col 12",
      ],
      [
        "RECURSIVE W(_)\nP(p) == INSTANCE N WITH v <- p\nW(k) == IF k = 0 THEN x' = x ELSE W(k - 1)\nG == (P(x)!L(0))'",
        "line 7, col 6 to line 7, col 17",
      ],
      [
        "G == LET RECURSIVE W(_)\n         J == INSTANCE N WITH v <- x\n         W(k) == IF k = 0 THEN x' = x ELSE W(k - 1)\n     IN (J!L(0))' /\\ W(1)",
        "line 7, col 9 to line 7, col 17",
      ],
      [
        "RECURSIVE W(_)\nLOCAL INSTANCE P\nW(k) == IF k = 0 THEN x' = x ELSE W(k - 1)\nG == (H)'",
        "line 7, col 6 to line 7, col 9",
      ],
    ])("raises the level of an instance written inside it: %#", async (body, location) => {
      await expect(checkWith(early, body)).rejects.toThrow(
        createSanyError([
          {
            location: `${location} of module M`,
            message:
              "Level error in applying operator ':\nThe level of argument 1 exceeds the maximum level allowed by the operator.",
          },
        ]),
      );
    });

    it.each([
      {
        inner: early,
        body: "Inv == [](x + 1 > 0)\nRECURSIVE W(_)\nINSTANCE N WITH v <- x\nW(k) == IF k = 0 THEN x' = x ELSE W(k - 1)",
        sany: "line 4, col 8 to line 4, col 20: [] followed by action not of form [A]_v.",
      },
      {
        inner: "---- MODULE N ----\nEXTENDS Naturals, P\nVARIABLE v\nL(n) == TRUE\n====",
        body: "RECURSIVE W(_)\nINSTANCE N WITH v <- x\nW(k) == IF k = 0 THEN x' = x ELSE W(k - 1)\nG == (H)'",
        sany: "line 7, col 6 to line 7, col 9: Level error in applying operator '",
      },
    ])(
      "keeps out a definition an unnamed INSTANCE shares with a parameter-free module, where SANY reports $sany",
      async (row) => {
        expect((await checkWith(row.inner, row.body)).status).toBe("success");
      },
    );
  });

  it.each([
    ["EXTENDS Base\nVARIABLE x\nE == V([]x, 0)", "line 4, col 6 to line 4, col 14", "V"],
    [
      "EXTENDS Naturals\nVARIABLE x\nI == INSTANCE Base\nE == I!V([]x, 0)",
      "line 5, col 6 to line 5, col 16",
      "I!V",
    ],
    [
      "EXTENDS Naturals\nVARIABLE x\nE == LET J == INSTANCE Base IN J!V([]x, 0)",
      "line 4, col 32 to line 4, col 42",
      "J!V",
    ],
    [
      "EXTENDS Naturals\nVARIABLE x\nI == INSTANCE Mid\nE == I!U([]x)",
      "line 5, col 6 to line 5, col 13",
      "I!U",
    ],
    ["EXTENDS Mid\nVARIABLE x\nE == U([]x)", "line 4, col 6 to line 4, col 11", "U"],
    [
      "EXTENDS Naturals\nVARIABLE x\n---- MODULE Inner ----\nEXTENDS Naturals\nRECURSIVE V(_, _)\nV(a, n) == IF n = 0 THEN a ELSE V(a, n - 1)\n====\nI == INSTANCE Inner\nE == I!V([]x, 0)",
      "line 10, col 6 to line 10, col 16",
      "I!V",
    ],
  ])(
    "levels a recursive operator of another module with its section in %j like SANY",
    async (source, location, operator) => {
      const modules: Record<string, string> = {
        Base: "EXTENDS Naturals\nRECURSIVE V(_, _)\nV(a, n) == IF n = 0 THEN a ELSE V(a, n - 1)",
        Mid: "EXTENDS Base\nU(a) == V(a, 1)",
      };
      await expect(
        check({
          source: `---- MODULE M ----\n${source}\nInit == x = 0\nNext == x' = x\n====`,
          config: "INIT Init\nNEXT Next",
          loadModule: (name) =>
            name in modules ? `---- MODULE ${name} ----\n${modules[name]}\n====` : undefined,
        }),
      ).rejects.toThrow(
        createSanyError([
          {
            location: `${location} of module M`,
            message: `Level error in applying operator ${operator}:\nThe level of argument 1 exceeds the maximum level allowed by the operator.`,
          },
        ]),
      );
    },
  );

  it("checks the levels of proof steps, their facts, and the definitions they make like SANY", async () => {
    const setError =
      "Level error in applying operator $SetEnumerate:\nThe level of argument 1 exceeds the maximum level allowed by the operator.";
    await expect(
      check({
        source:
          "---- MODULE M ----\nVARIABLE x\nTHEOREM TRUE\n<1>1. {[]x} = 1\n  <2>1. CASE {<>x} = 1\n  <2> QED BY {[]x} = 1\n<1> DEFINE D == {<>x}\n<1>2. {D} = 1\n<1> USE {[]x} = 1\n<1> QED\nUSE {<>x} = 1\nInit == x = 0\nNext == x' = x\n====",
        config: "INIT Init\nNEXT Next",
      }),
    ).rejects.toThrow(
      createSanyError(
        [
          ["line 4, col 7 to line 4, col 11", setError],
          ["line 5, col 14 to line 5, col 18", setError],
          ["line 6, col 14 to line 6, col 18", setError],
          ["line 5, col 9 to line 5, col 22", "Non-constant CASE for temporal goal."],
          ["line 7, col 17 to line 7, col 21", setError],
          ["line 8, col 7 to line 8, col 9", setError],
          ["line 9, col 9 to line 9, col 13", setError],
          ["line 11, col 5 to line 11, col 9", setError],
        ].map((error) => ({ location: `${error[0]} of module M`, message: error[1] })),
      ),
    );
  });

  it("checks definitions, then named facts, then the rest of a module like SANY", async () => {
    const setError =
      "Level error in applying operator $SetEnumerate:\nThe level of argument 1 exceeds the maximum level allowed by the operator.";
    const assumeError =
      "Level error: assumptions must be level 0 (Constant), \nbut this one has level 3.";
    await expect(
      check({
        source:
          "---- MODULE M ----\nVARIABLE x\nASSUME {<>x} = 1\nTHEOREM T == {<>x} = 1\n  BY {[]x} = 1\nASSUME N == {[]x} = 1\nTHEOREM {[]x} = 1\nA == {[]x}\nInit == x = 0\nNext == x' = x\n====",
        config: "INIT Init\nNEXT Next",
      }),
    ).rejects.toThrow(
      createSanyError(
        [
          ["line 8, col 6 to line 8, col 10", setError],
          ["line 4, col 14 to line 4, col 18", setError],
          ["line 6, col 13 to line 6, col 17", setError],
          ["line 3, col 8 to line 3, col 12", setError],
          ["line 3, col 1 to line 3, col 16", assumeError],
          ["line 5, col 6 to line 5, col 10", setError],
          ["line 6, col 1 to line 6, col 21", assumeError],
          ["line 7, col 9 to line 7, col 13", setError],
        ].map((error) => ({ location: `${error[0]} of module M`, message: error[1] })),
      ),
    );
  });

  it("checks each prefix of a chain of infix /\\ or \\/ like SANY", async () => {
    const setError =
      "Level error in applying operator $SetEnumerate:\nThe level of argument 1 exceeds the maximum level allowed by the operator.";
    await expect(
      check({
        source:
          "---- MODULE M ----\nVARIABLE x\nA == (x' = x) /\\ [](x = 1) /\\ TRUE\nB == ((x' = x)) \\/ [](x = 1) \\/ (x' = x)\nC == ({[]x} = 1) /\\ (x' = x) /\\ []({<>x} = 1)\nInit == x = 0\nNext == x' = x\n====",
        config: "INIT Init\nNEXT Next",
      }),
    ).rejects.toThrow(
      createSanyError(
        [
          [
            "line 3, col 6 to line 3, col 26",
            "\\land has both temporal formula and action as arguments.",
          ],
          [
            "line 4, col 6 to line 4, col 28",
            "\\lor has both temporal formula and action as arguments.",
          ],
          [
            "line 4, col 6 to line 4, col 40",
            "\\lor has both temporal formula and action as arguments.",
          ],
          ["line 5, col 7 to line 5, col 11", setError],
          [
            "line 5, col 6 to line 5, col 28",
            "\\land has both temporal formula and action as arguments.",
          ],
          ["line 5, col 36 to line 5, col 40", setError],
        ].map((error) => ({ location: `${error[0]} of module M`, message: error[1] })),
      ),
    );
  });

  it("rejects an ASSUME above constant level like SANY", async () => {
    await expect(
      check({
        source:
          "---- MODULE M ----\nVARIABLE x\nASSUME x' = x\nASSUME x = 1\nInit == x = 0\nNext == x' = x\n====",
        config: "INIT Init\nNEXT Next",
      }),
    ).rejects.toThrow(
      createSanyError([
        {
          location: "line 3, col 1 to line 3, col 13 of module M",
          message:
            "Level error: assumptions must be level 0 (Constant), \nbut this one has level 2.",
        },
        {
          location: "line 4, col 1 to line 4, col 12 of module M",
          message:
            "Level error: assumptions must be level 0 (Constant), \nbut this one has level 1.",
        },
      ]),
    );
  });

  it.each(["x ~> []x", "<><<x'>>_x", "[][x']_x", "\\A i \\in x' : x'", "[](LET A == x' IN A)"])(
    "accepts %s",
    async (definition) => {
      expect((await checkDefinition(definition)).status).toBe("success");
    },
  );

  it.each([
    "SelectSeq(s, LAMBDA a : a' = 1)",
    "SortSeq(s, LAMBDA a, b : a' = b)",
    "SortSeq(s, LAMBDA a, b : a = b')",
  ])("rejects a primed sequence where %s primes its elements", async (application) => {
    await expect(
      check({
        source: `---- MODULE M ----\nEXTENDS Sequences, TLC\nVARIABLE x\nF(s) == ${application}\nG == F(x')\nInit == x = 0\nNext == x' = x\n====`,
        config: "INIT Init\nNEXT Next",
      }),
    ).rejects.toThrow(
      createSemanticError(
        "Level error in applying operator F:\nThe level of argument 1 exceeds the maximum level allowed by the operator.",
        {
          module: "M",
          start: { line: 5, column: 6 },
          end: { line: 5, column: 10 },
        },
      ),
    );
  });

  it("checks the levels of _Possible's operators like SANY", async () => {
    await expect(
      check({
        source:
          "---- MODULE M ----\nEXTENDS _Possible\nVARIABLE x\nF == _CheckName([](x = 1))\nG == _Track(TRUE, []x)\nH == [](_Track(x' = 1, \"n\"))\nInit == x = 0\nNext == x' = x\n====",
        config: "INIT Init\nNEXT Next",
      }),
    ).rejects.toThrow(
      createSanyError([
        {
          location: "line 4, col 6 to line 4, col 26 of module M",
          message:
            "Level error in applying operator _CheckName:\nThe level of argument 1 exceeds the maximum level allowed by the operator.",
        },
        {
          location: "line 5, col 6 to line 5, col 22 of module M",
          message:
            "Level error in applying operator _Track:\nThe level of argument 2 exceeds the maximum level allowed by the operator.",
        },
      ]),
    );
  });

  it("levels an operator that a builtin replaced by its TLA+, as SANY does", async () => {
    const result = await check({
      source:
        '---- MODULE M ----\nEXTENDS Naturals, IOUtils\nVARIABLE x\nInv == IF x = 5 THEN Serialize(x\', "f", [format |-> "NDJSON"]) = 0 ELSE TRUE\nInit == x = 0\nNext == x\' = x\n====',
      config: "INIT Init\nNEXT Next\nINVARIANT Inv",
      loadModule: (name) =>
        name === "IOUtils"
          ? "---- MODULE IOUtils ----\nLOCAL INSTANCE Integers\nSerialize(value, dest, options) ==\n  CHOOSE r \\in [exitValue : Int, stdout : STRING, stderr : STRING] : TRUE\n===="
          : undefined,
    });
    expect(result.distinctStates).toBe(1);
  });

  it("rejects an argument above the level an instantiated operator allows, naming it like SANY", async () => {
    await expect(
      check({
        source:
          "---- MODULE M ----\nVARIABLE x\n---- MODULE Inner ----\nVARIABLE y\nFoo == y' = 0\n====\nI(z) == INSTANCE Inner WITH y <- z\nFooBar == I(x')!Foo\nInit == x = 0\nNext == x' = x\n====",
        config: "INIT Init\nNEXT Next",
      }),
    ).rejects.toThrow("Level error in applying operator I!Foo:");
  });

  it.each([
    [
      "b == x' ~> []x\nh == <>(x')\nbar == [](x')\nn == \\A i \\in {}, j \\in x' : []x",
      [
        [
          "line 3, col 6 to line 3, col 14",
          "Action used where only temporal formula or state predicate allowed.",
        ],
        ["line 4, col 6 to line 4, col 11", "<> followed by action not of form <<A>>_v."],
        ["line 5, col 8 to line 5, col 13", "[] followed by action not of form [A]_v."],
        ["line 6, col 25 to line 6, col 26", "Action-level bound of quantified temporal formula."],
      ],
    ],
    [
      "Foo == [ab |-> 1, c |-> 2, ab |-> 3, c |-> 4]\nBar == [a : {1}, a : {2}]",
      [
        ["line 3, col 28 to line 3, col 29", "Non-unique fields in constructor."],
        ["line 3, col 38 to line 3, col 38", "Non-unique fields in constructor."],
        ["line 4, col 18 to line 4, col 18", "Non-unique fields in constructor."],
      ],
    ],
    [
      "THEOREM ASSUME NEW y, []y PROVE <>y\n<1>1. TAKE z \\in {x}\n<1>2. CASE []y\n  <2>1. HAVE x = 4\n  <2>2. QED\n<1>3. PICK c \\in {x} : <>(x = c)\n<1>4. QED",
      [
        [
          "line 6, col 9 to line 6, col 18",
          "Non-constant TAKE, WITNESS, or HAVE for temporal goal.",
        ],
        ["line 8, col 18 to line 8, col 20", "Non-constant bound of temporal PICK."],
        [
          "line 4, col 7 to line 4, col 20",
          "Non-constant TAKE, WITNESS, or HAVE for temporal goal.",
        ],
        ["line 5, col 7 to line 5, col 14", "Non-constant CASE for temporal goal."],
      ],
    ],
    [
      "THEOREM [](x = 0)\n<1>1. HAVE x = 1\n<1>2. QED\n---- MODULE Inner ----\nCONSTANT c\nASSUME c = {}\n====\nI == INSTANCE Inner WITH c <- [](x = 0)",
      [
        [
          "line 4, col 7 to line 4, col 16",
          "Non-constant TAKE, WITNESS, or HAVE for temporal goal.",
        ],
        [
          "line 10, col 1 to line 10, col 39",
          "Level error in instantiating module 'Inner':\nThe level of the expression or operator substituted for 'c' \nmust be at most 2.",
        ],
      ],
    ],
    [
      "CONSTANT d\nTHEOREM ASSUME NEW m \\in []d, NEW n \\in <>d PROVE TRUE\nTHEOREM TRUE\n<1>1. SUFFICES ASSUME NEW k \\in []d PROVE TRUE\n  OBVIOUS\n<1>2. QED",
      [
        ["line 4, col 16 to line 4, col 28", "Level error:\nTemporal formula used as set."],
        ["line 4, col 31 to line 4, col 43", "Level error:\nTemporal formula used as set."],
        ["line 6, col 23 to line 6, col 35", "Level error:\nTemporal formula used as set."],
      ],
    ],
    [
      "THEOREM ASSUME NEW TEMPORAL f PROVE TRUE\n<1>1. CASE x = 1\n  <2>1. TAKE y \\in {x}\n  <2> QED\n<1>2. ASSUME NEW ACTION g PROVE TRUE\n  <2>1. HAVE x = 1\n  <2> QED\n<1>3. ASSUME NEW TEMPORAL h PROVE TRUE\n  <2>1. HAVE x = 1\n  <2> QED\n<1> QED",
      [
        [
          "line 11, col 9 to line 11, col 18",
          "Non-constant TAKE, WITNESS, or HAVE for temporal goal.",
        ],
        ["line 4, col 7 to line 4, col 16", "Non-constant CASE for temporal goal."],
        [
          "line 5, col 9 to line 5, col 22",
          "Non-constant TAKE, WITNESS, or HAVE for temporal goal.",
        ],
      ],
    ],
    [
      "THEOREM ASSUME NEW TEMPORAL F, NEW k \\in F PROVE TRUE\nTHEOREM ASSUME NEW ACTION A, NEW j \\in A PROVE TRUE",
      [["line 3, col 32 to line 3, col 42", "Level error:\nTemporal formula used as set."]],
    ],
    [
      "Spec == x = 0 /\\ [][x' = x]_x\nL == []Spec!2!1\nE == <>Spec!2!1",
      [
        ["line 4, col 6 to line 4, col 15", "[] followed by action not of form [A]_v."],
        ["line 5, col 6 to line 5, col 15", "<> followed by action not of form <<A>>_v."],
      ],
    ],
    [
      "Pr(p) == p'\nPrime(F(_), a) == F(a)'\nD == Prime(Pr, []x)",
      [
        [
          "line 5, col 6 to line 5, col 19",
          "Level error in applying operator Prime:\nThe level of argument 1 exceeds the maximum level allowed by the operator.",
        ],
        [
          "line 5, col 6 to line 5, col 19",
          "Level error in applying operator Prime:\nThe level of argument 2 exceeds the maximum level allowed by the operator.",
        ],
        [
          "line 5, col 6 to line 5, col 19",
          "Level error in applying operator Prime:\nThe level of argument 2 exceeds the maximum level allowed by the operator.",
        ],
      ],
    ],
  ])("reports every error SANY reports in %j", async (definitions, errors) => {
    await expect(
      check({
        source: `---- MODULE M ----\nVARIABLE x\n${definitions}\nInit == x = 0\nNext == x' = x\n====`,
        config: "INIT Init\nNEXT Next",
      }),
    ).rejects.toThrow(
      createSanyError(
        errors.map((entry) => ({ location: `${entry[0]} of module M`, message: entry[1] })),
      ),
    );
  });

  it("checks the proof of a labeled temporal theorem or step, which SANY skips", async () => {
    await expect(
      check({
        source:
          "---- MODULE M ----\nVARIABLE x\nTHEOREM T == t :: [](x = 0)\n<1>1. HAVE x = 1\n<1>2. CASE x = 1\n  <2>1. TAKE y \\in {x}\n  <2> QED\n<1>3. s :: [](x = 0)\n  <2>1. WITNESS x \\in {1}\n  <2> QED\n<1> QED\nInit == x = 0\nNext == x' = x\n====",
        config: "INIT Init\nNEXT Next",
      }),
    ).rejects.toThrow(
      createSanyError(
        [
          [
            "line 9, col 9 to line 9, col 25",
            "Non-constant TAKE, WITNESS, or HAVE for temporal goal.",
          ],
          [
            "line 4, col 7 to line 4, col 16",
            "Non-constant TAKE, WITNESS, or HAVE for temporal goal.",
          ],
          ["line 5, col 7 to line 5, col 16", "Non-constant CASE for temporal goal."],
          [
            "line 6, col 9 to line 6, col 22",
            "Non-constant TAKE, WITNESS, or HAVE for temporal goal.",
          ],
        ].map((entry) => ({ location: `${entry[0]} of module M`, message: entry[1] })),
      ),
    );
  });

  it("checks a proof with the NEW symbols and definitions in scope, as SANY does", async () => {
    await expect(
      check({
        source:
          "---- MODULE M ----\nVARIABLE x\nTHEOREM ASSUME NEW ACTION a PROVE TRUE\n<1>1. a' = 1\n  OBVIOUS\n<1>2. ASSUME NEW ACTION b PROVE TRUE\n  <2>1. b' = 1\n    OBVIOUS\n  <2> QED\n<1>3. SUFFICES ASSUME NEW ACTION c PROVE TRUE\n  OBVIOUS\n<1>4. c' = 1\n  OBVIOUS\n<1> QED\nTHEOREM ASSUME NEW VARIABLE v PROVE [](x = 0)\n<1> DEFINE D == x\n<1>1. HAVE v = 1\n<1>2. CASE D = 1\n<1> QED\nInit == x = 0\nNext == x' = x\n====",
        config: "INIT Init\nNEXT Next",
      }),
    ).rejects.toThrow(
      createSanyError(
        [
          ...[
            "line 4, col 7 to line 4, col 8",
            "line 7, col 9 to line 7, col 10",
            "line 12, col 7 to line 12, col 8",
          ].map((location) => [
            location,
            "Level error in applying operator ':\nThe level of argument 1 exceeds the maximum level allowed by the operator.",
          ]),
          [
            "line 17, col 7 to line 17, col 16",
            "Non-constant TAKE, WITNESS, or HAVE for temporal goal.",
          ],
          ["line 18, col 7 to line 18, col 16", "Non-constant CASE for temporal goal."],
        ].map((entry) => ({ location: `${entry[0]} of module M`, message: entry[1] })),
      ),
    );
  });

  it("checks an INSTANCE step in place and a proof's instance definitions after its steps, as SANY does", async () => {
    const prime =
      "Level error in applying operator ':\nThe level of argument 1 exceeds the maximum level allowed by the operator.";
    const constant =
      "Level error in instantiating module 'Inner':\nThe level of the expression or operator substituted for 'c' \nmust be at most 0.";
    await expect(
      check({
        source:
          "---- MODULE M ----\nVARIABLE x\n---- MODULE Inner ----\nCONSTANT c\nVARIABLE z\nIZ == z\n====\nI0 == INSTANCE Inner WITH c <- 1, z <- x\nTHEOREM ASSUME NEW VARIABLE y PROVE TRUE\n<1> N == INSTANCE Inner WITH c <- y, z <- (x')'\n<1>1. (x')' = 1\n  OBVIOUS\n<1> INSTANCE Inner WITH c <- x, z <- (x')'\n<1>2. (x')' = 1\n  OBVIOUS\n<1> QED\nInit == x = 0\nNext == x' = x\n====",
        config: "INIT Init\nNEXT Next",
      }),
    ).rejects.toThrow(
      createSanyError(
        [
          ["line 11, col 7 to line 11, col 11", prime],
          ["line 13, col 38 to line 13, col 42", prime],
          ["line 13, col 5 to line 13, col 42", constant],
          ["line 14, col 7 to line 14, col 11", prime],
          ["line 10, col 43 to line 10, col 47", prime],
          ["line 10, col 5 to line 10, col 47", constant],
        ].map((entry) => ({ location: `${entry[0]} of module M`, message: entry[1] })),
      ),
    );
  });

  it("checks a LET instance in an ASSUME/PROVE or a proof step with the NEW symbols in scope, as SANY does", async () => {
    await expect(
      check({
        source:
          "---- MODULE M ----\nVARIABLE x\n---- MODULE Inner ----\nCONSTANT c\nVARIABLE z\nIZ == z\n====\nI0 == INSTANCE Inner WITH c <- 1, z <- x\nTHEOREM ASSUME NEW VARIABLE y PROVE LET N == INSTANCE Inner WITH c <- y, z <- x IN TRUE\nTHEOREM TRUE\n<1>1. LET N == INSTANCE Inner WITH c <- x, z <- x IN TRUE\n  OBVIOUS\n<1> QED\nTHEOREM ASSUME NEW VARIABLE w PROVE TRUE\n<1>1. LET N == INSTANCE Inner WITH c <- w, z <- x IN TRUE\n  OBVIOUS\n<1> QED\nTHEOREM U == LET N == INSTANCE Inner WITH c <- x, z <- x IN TRUE\nInit == x = 0\nNext == x' = x\n====",
        config: "INIT Init\nNEXT Next",
      }),
    ).rejects.toThrow(
      createSanyError(
        [
          "line 18, col 18 to line 18, col 56",
          "line 9, col 41 to line 9, col 79",
          "line 11, col 11 to line 11, col 49",
          "line 15, col 11 to line 15, col 49",
        ].map((location) => ({
          location: `${location} of module M`,
          message:
            "Level error in instantiating module 'Inner':\nThe level of the expression or operator substituted for 'c' \nmust be at most 0.",
        })),
      ),
    );
  });

  it("gives the definitions that a proof or a LET in a proof instantiates their levels, as SANY does", async () => {
    await expect(
      check({
        source:
          "---- MODULE M ----\nVARIABLE x\n---- MODULE Inner ----\nCONSTANT c\nVARIABLE z\nIZ == z'\nIC(a) == <<c, a>>\n====\nI0 == INSTANCE Inner WITH c <- 1, z <- x\nTHEOREM ASSUME NEW CONSTANT y PROVE TRUE\n<1> N == INSTANCE Inner WITH c <- y, z <- x\n<1>1. (N!IZ)' = 1\n  OBVIOUS\n<1>2. N!IC(x')' = 1\n  OBVIOUS\n<1> INSTANCE Inner WITH c <- 1, z <- x\n<1>3. (IZ)' = 1\n  OBVIOUS\n<1>4. LET K == INSTANCE Inner WITH c <- y, z <- x IN (K!IZ)' = 1\n  OBVIOUS\n<1> QED\nInit == x = 0\nNext == x' = x\n====",
        config: "INIT Init\nNEXT Next",
      }),
    ).rejects.toThrow(
      createSanyError(
        [
          "line 12, col 7 to line 12, col 13",
          "line 14, col 7 to line 14, col 15",
          "line 17, col 7 to line 17, col 11",
          "line 19, col 54 to line 19, col 60",
        ].map((location) => ({
          location: `${location} of module M`,
          message:
            "Level error in applying operator ':\nThe level of argument 1 exceeds the maximum level allowed by the operator.",
        })),
      ),
    );
  });

  it("reports a level error inside a theorem where a definition before it selects it, as SANY does", async () => {
    await expect(
      check({
        source:
          "---- MODULE M ----\nVARIABLE x\nB == \\E b \\in {x'} : b\nTHEOREM T == t :: (B /\\ [](x = 1))\nD == T!t /\\ (x' = 1 /\\ [](x = 1))\nInit == x = 0\nNext == x' = x\n====",
        config: "INIT Init\nNEXT Next",
      }),
    ).rejects.toThrow(
      createSanyError(
        ["line 4, col 20 to line 4, col 33", "line 5, col 14 to line 5, col 32"].map(
          (location) => ({
            location: `${location} of module M`,
            message: "\\land has both temporal formula and action as arguments.",
          }),
        ),
      ),
    );
  });

  it("checks a label it checked before as level-correct, as SANY does", async () => {
    const sfError =
      "Level error in applying operator $SF:\nThe level of argument 1 exceeds the maximum level allowed by the operator.";
    await expect(
      check({
        source:
          "---- MODULE M ----\nVARIABLE x\nB == \\E b \\in {x'} : b\nTHEOREM T == t :: (B /\\ [](x = 1))\n<1>1. SF_T!t(x' = 1)\n  OBVIOUS\n<1> QED\nD == SF_T!t(x' = 1)\nD2 == SF_T!t(x' = 1)\nInit == x = 0\nNext == x' = x\n====",
        config: "INIT Init\nNEXT Next",
      }),
    ).rejects.toThrow(
      createSanyError([
        {
          location: "line 4, col 20 to line 4, col 33 of module M",
          message: "\\land has both temporal formula and action as arguments.",
        },
        { location: "line 9, col 7 to line 9, col 20 of module M", message: sfError },
        { location: "line 5, col 7 to line 5, col 20 of module M", message: sfError },
      ]),
    );
  });

  it("checks a label selected through an instance as level-correct, as SANY does", async () => {
    const exceeds = "The level of argument 1 exceeds the maximum level allowed by the operator.";
    await expect(
      check({
        source:
          "---- MODULE M ----\nVARIABLE x\n---- MODULE In ----\nVARIABLE v\nB == \\E b \\in {v'} : b\nTHEOREM T == t :: (B /\\ [](v = 1))\nC == c :: ([](v = 1))\n====\nI == INSTANCE In WITH v <- x'\nD == SF_I!T!t(x' = 1)\nE == (I!C!c)'\nInit == x = 0\nNext == x' = x\n====",
        config: "INIT Init\nNEXT Next",
      }),
    ).rejects.toThrow(
      createSanyError([
        {
          location: "line 6, col 20 to line 6, col 33 of module M",
          message: "\\land has both temporal formula and action as arguments.",
        },
        {
          location: "line 10, col 6 to line 10, col 21 of module M",
          message: `Level error in applying operator $SF:\n${exceeds}`,
        },
        {
          location: "line 11, col 6 to line 11, col 13 of module M",
          message: `Level error in applying operator ':\n${exceeds}`,
        },
        {
          location: "line 9, col 1 to line 9, col 29 of module M",
          message:
            "Level error in instantiating module 'In':\nThe level of the expression or operator substituted for 'v' \nmust be at most 1.",
        },
      ]),
    );
  });

  it.each([
    [
      "I == INSTANCE In\nJ(p) == INSTANCE In\nD == SF_I!T!t(x' = 1)\nE == (J(1)!C!c)'",
      ["line 10, col 6 to line 10, col 21", "line 11, col 6 to line 11, col 16"],
    ],
    [
      "INSTANCE In\nD == SF_T!t(x' = 1)\nE == (C!c)'",
      ["line 9, col 6 to line 9, col 19", "line 10, col 6 to line 10, col 11"],
    ],
  ])(
    "checks a label selected through an instance that substitutes nothing as level-correct, as SANY does: %s",
    async (instances, ranges) => {
      const exceeds = "The level of argument 1 exceeds the maximum level allowed by the operator.";
      await expect(
        check({
          source: `---- MODULE M ----\nVARIABLE x\n---- MODULE In ----\nB == \\E b \\in {x'} : b\nTHEOREM T == t :: (B /\\ [](x = 1))\nC == c :: ([](x = 1))\n====\n${instances}\nInit == x = 0\nNext == x' = x\n====`,
          config: "INIT Init\nNEXT Next",
        }),
      ).rejects.toThrow(
        createSanyError([
          {
            location: "line 5, col 20 to line 5, col 33 of module M",
            message: "\\land has both temporal formula and action as arguments.",
          },
          {
            location: `${ranges[0]} of module M`,
            message: `Level error in applying operator $SF:\n${exceeds}`,
          },
          {
            location: `${ranges[1]} of module M`,
            message: `Level error in applying operator ':\n${exceeds}`,
          },
        ]),
      );
    },
  );

  it.each([
    [
      "VARIABLE x, v\n---- MODULE In ----\nVARIABLE v\nTHEOREM T == t :: ((v' = 1) /\\ [](v = 1))",
      [
        "line 5, col 20 to line 5, col 40",
        "line 8, col 6 to line 8, col 21",
        "line 4, col 10 to line 4, col 10",
        "v",
        "line 2, col 13 to line 2, col 13",
      ],
    ],
    [
      "VARIABLE x\nCONSTANT k\n---- MODULE In ----\nCONSTANT k\nTHEOREM T == t :: ((k' = 1) /\\ []TRUE)",
      [
        "line 6, col 20 to line 6, col 37",
        "line 9, col 6 to line 9, col 21",
        "line 5, col 10 to line 5, col 10",
        "k",
        "line 3, col 10 to line 3, col 10",
      ],
    ],
  ])(
    "checks a label selected through an instance of a module that only redeclares its enclosing module's names as level-correct, as SANY does: %s",
    async (modules, expected) => {
      await expect(
        check({
          source: `---- MODULE M ----\n${modules}\n====\nI == INSTANCE In\nD == SF_I!T!t(x' = 1)\nInit == x = 0\nNext == x' = x\n====`,
          config: "INIT Init\nNEXT Next",
        }),
      ).rejects.toThrow(
        createSanyError(
          [
            {
              location: `${expected[0]} of module M`,
              message: "\\land has both temporal formula and action as arguments.",
            },
            {
              location: `${expected[1]} of module M`,
              message:
                "Level error in applying operator $SF:\nThe level of argument 1 exceeds the maximum level allowed by the operator.",
            },
          ],
          {
            warnings: [
              {
                location: `${expected[2]} of module M`,
                message: `Multiple declarations or definitions for symbol ${expected[3]}.  \nThis duplicates the one at ${expected[4]} of module M.`,
              },
            ],
          },
        ),
      );
    },
  );

  it.each([
    [
      "THEOREM T == ASSUME NEW CONSTANT q, (<>q) /\\ TRUE PROVE TRUE\n<1>1. T!2!1 \\/ (v' = v)\n  OBVIOUS\n<1> QED",
      "line 4, col 7 to line 4, col 23",
      "\\lor",
    ],
    [
      "THEOREM T == ASSUME NEW CONSTANT q, l :: (<>q) PROVE TRUE\n<1>1. T!l \\/ (v' = v)\n  OBVIOUS\n<1> QED",
      "line 4, col 7 to line 4, col 21",
      "\\lor",
    ],
    [
      "THEOREM T == ASSUME NEW CONSTANT q, \\A y : l(y) :: <>(y = q) PROVE TRUE\n<1>1. T!l(1) \\/ (v' = v)\n  OBVIOUS\n<1> QED",
      "line 4, col 7 to line 4, col 24",
      "\\lor",
    ],
    [
      "THEOREM TRUE\n<1>1. ASSUME NEW CONSTANT r, <>r PROVE TRUE\n  <2>1. <1>1!2 \\/ (v' = v)\n    OBVIOUS\n  <2> QED\n<1> QED",
      "line 5, col 9 to line 5, col 26",
      "\\lor",
    ],
    [
      "THEOREM T == ASSUME NEW CONSTANT q, \\A y : <>(y = q) PROVE TRUE\n<1>1. T!2!(1) \\/ (v' = v)\n  OBVIOUS\n<1> QED",
      "line 4, col 7 to line 4, col 25",
      "\\lor",
    ],
    [
      "THEOREM T == ASSUME NEW CONSTANT q, (x' /\\ []x) PROVE TRUE\n<1>1. T!2 \\/ TRUE\n  OBVIOUS\n<1> QED",
      "line 3, col 38 to line 3, col 46",
      "\\land",
    ],
  ])(
    "levels a selection of a goal's clause in its proof as the clause, as SANY does: %s",
    async (theorem, location, operator) => {
      await expect(
        check({
          source: `---- MODULE M ----\nVARIABLE v, x\n${theorem}\nInit == v = 0 /\\ x = 0\nNext == v' = v /\\ x' = x\n====`,
          config: "INIT Init\nNEXT Next",
        }),
      ).rejects.toThrow(
        createSanyError([
          {
            location: `${location} of module M`,
            message: `${operator} has both temporal formula and action as arguments.`,
          },
        ]),
      );
    },
  );

  const primed =
    "Level error in applying operator ':\nThe level of argument 1 exceeds the maximum level allowed by the operator.";
  const getSubstitutedError = (name: string, maximum: number) =>
    `Level error in instantiating module 'L':\nThe level of the expression or operator substituted for '${name}' \nmust be at most ${maximum}.`;
  const nestedError =
    "Level error in instantiating module 'P':\nThe level of the expression or operator substituted for 'd' \nmust be at most 2.";
  it.each([
    [
      "CONSTANT c\nTHEOREM T == ASSUME TRUE PROVE {c} = {1}",
      "c <- [](x = 1)",
      "E == (I3!T!2)'",
      "",
      [
        ["line 8, col 6 to line 8, col 14", primed],
        ["line 7, col 1 to line 7, col 36", getSubstitutedError("c", 2)],
      ],
    ],
    [
      "CONSTANT c\nTHEOREM T == ({c} = {1}) /\\ TRUE",
      "c <- [](x = 1)",
      "E == (I3!T!1)'",
      "",
      [
        ["line 8, col 6 to line 8, col 14", primed],
        ["line 7, col 1 to line 7, col 36", getSubstitutedError("c", 2)],
      ],
    ],
    [
      "CONSTANT c\nTHEOREM T == ASSUME TRUE PROVE {c} = {1}",
      "c <- <>(x = 1)",
      "E == (I3!T!2)'",
      "",
      [
        ["line 8, col 6 to line 8, col 14", primed],
        ["line 7, col 1 to line 7, col 36", getSubstitutedError("c", 2)],
      ],
    ],
    [
      "CONSTANT c\nTHEOREM T == ASSUME TRUE PROVE {c} = {1}",
      "c <- [](x = 1)",
      "E == ENABLED I3!T!2",
      "",
      [
        [
          "line 8, col 6 to line 8, col 19",
          "Level error in applying operator ENABLED:\nThe level of argument 1 exceeds the maximum level allowed by the operator.",
        ],
        ["line 7, col 1 to line 7, col 36", getSubstitutedError("c", 2)],
      ],
    ],
    [
      "CONSTANT c\nTHEOREM T == ASSUME TRUE PROVE {c} = {1}",
      "c <- [](x = 1)",
      "E == (I3!T!2)'",
      "---- MODULE P ----\nCONSTANT c\nB == {c}\n====\nN == INSTANCE P WITH c <- 1\n",
      [
        ["line 13, col 6 to line 13, col 14", primed],
        ["line 12, col 1 to line 12, col 36", getSubstitutedError("c", 2)],
      ],
    ],
    [
      "VARIABLE y\nTHEOREM T == ASSUME TRUE PROVE (y')' = y",
      "y <- x",
      "E == (I3!T!2)'",
      "",
      [["line 5, col 32 to line 5, col 36", primed]],
    ],
    [
      "VARIABLE y\nTHEOREM T == ASSUME TRUE PROVE {y} = {1}",
      "y <- [](x = 1)",
      "E == (I3!T!2)'",
      "",
      [
        ["line 8, col 6 to line 8, col 14", primed],
        ["line 7, col 1 to line 7, col 36", getSubstitutedError("y", 1)],
        ["line 7, col 1 to line 7, col 36", getSubstitutedError("y", 2)],
      ],
    ],
    [
      "VARIABLE y\nTHEOREM T == ASSUME (y')' = y PROVE {y} = {1}",
      "y <- [](x = 1)",
      "E == (I3!T!2)'",
      "",
      [
        ["line 5, col 21 to line 5, col 25", primed],
        ["line 8, col 6 to line 8, col 14", primed],
        ["line 7, col 1 to line 7, col 36", getSubstitutedError("y", 1)],
      ],
    ],
    [
      "CONSTANT c\nVARIABLE y\nBad == (y')'\nTHEOREM T == ASSUME TRUE PROVE {c} = {1}",
      "c <- [](x = 1), y <- x",
      "E == (I3!T!2)'",
      "",
      [
        ["line 6, col 8 to line 6, col 12", primed],
        ["line 10, col 6 to line 10, col 14", primed],
        ["line 9, col 1 to line 9, col 44", getSubstitutedError("c", 0)],
      ],
    ],
    [
      "CONSTANT c\nTHEOREM T == ASSUME TRUE PROVE ({c} = {1}) /\\ (c = 1)",
      "c <- [](x = 1)",
      "E == (I3!T!2!2)'",
      "",
      [
        ["line 8, col 6 to line 8, col 16", primed],
        ["line 7, col 1 to line 7, col 36", getSubstitutedError("c", 2)],
      ],
    ],
    [
      "CONSTANT c\nTHEOREM T == ASSUME TRUE PROVE \\A y \\in {c} : y = 1",
      "c <- [](x = 1)",
      "E == (I3!T!2)'",
      "",
      [
        ["line 8, col 6 to line 8, col 14", primed],
        ["line 7, col 1 to line 7, col 36", getSubstitutedError("c", 2)],
      ],
    ],
    [
      "CONSTANT c\nTHEOREM T == ASSUME TRUE PROVE LET Q == {c} IN Q = {1}",
      "c <- [](x = 1)",
      "E == (I3!T!2)'",
      "",
      [
        ["line 8, col 6 to line 8, col 14", primed],
        ["line 7, col 1 to line 7, col 36", getSubstitutedError("c", 2)],
      ],
    ],
    [
      "CONSTANT c\nA(p) == {p} = {1}\nTHEOREM T == ASSUME TRUE PROVE A(c)",
      "c <- [](x = 1)",
      "E == (I3!T!2)'",
      "",
      [
        ["line 9, col 6 to line 9, col 14", primed],
        ["line 8, col 1 to line 8, col 36", getSubstitutedError("c", 2)],
      ],
    ],
    [
      "CONSTANT c\nVARIABLE y\nK == INSTANCE P WITH d <- [](y = 1)\nTHEOREM T == ASSUME TRUE PROVE K!B!1",
      "c <- 1, y <- x",
      "E == (I3!T!2)'",
      "---- MODULE P ----\nCONSTANT d\nB == {d} = {1}\n====\n",
      [
        ["line 10, col 1 to line 10, col 35", nestedError],
        ["line 14, col 6 to line 14, col 14", primed],
      ],
    ],
    [
      "CONSTANT c\nVARIABLE y\nK == INSTANCE P WITH d <- [](y = 1)\nTHEOREM T == ASSUME TRUE PROVE K!B!1 \\/ TRUE",
      "c <- 1, y <- x",
      "E == (I3!T!2)'",
      "---- MODULE P ----\nCONSTANT d\nB == {d} = {1}\n====\n",
      [
        ["line 10, col 1 to line 10, col 35", nestedError],
        ["line 14, col 6 to line 14, col 14", primed],
      ],
    ],
    [
      "CONSTANT c\nTHEOREM T == ASSUME TRUE PROVE LET K == INSTANCE P WITH c <- c IN K!B = {1}",
      "c <- [](x = 1)",
      "E == (I3!T!2)'",
      "---- MODULE P ----\nCONSTANT c\nB == {c}\n====\nN == INSTANCE P WITH c <- 1\n",
      [
        ["line 13, col 6 to line 13, col 14", primed],
        ["line 12, col 1 to line 12, col 36", getSubstitutedError("c", 2)],
      ],
    ],
    [
      "CONSTANT c\nVARIABLE w\nK == INSTANCE P WITH d <- c",
      "c <- [](x = 1), w <- x",
      "E == (I3!K!B!1)'",
      "---- MODULE P ----\nCONSTANT d\nB == {d} = {1}\n====\n",
      [
        ["line 13, col 6 to line 13, col 16", primed],
        ["line 12, col 1 to line 12, col 44", getSubstitutedError("c", 0)],
      ],
    ],
    [
      "CONSTANT c\nVARIABLE w\nK == INSTANCE P WITH d <- [](w = 1)",
      "c <- 1, w <- x",
      "E == (I3!K!B!1)'",
      "---- MODULE P ----\nCONSTANT d\nB == {d} = {1}\n====\n",
      [
        ["line 10, col 1 to line 10, col 35", nestedError],
        ["line 13, col 6 to line 13, col 16", primed],
      ],
    ],
  ])(
    "levels a selection through an instance from its instanced original and the substitutes, as SANY does: %s",
    async (instanced, substitution, use, preamble, errors) => {
      await expect(
        check({
          source: `---- MODULE M ----\nVARIABLE x\n${preamble}---- MODULE L ----\n${instanced}\n====\nI3 == INSTANCE L WITH ${substitution}\n${use}\nInit == x = 0\nNext == x' = x\n====`,
          config: "INIT Init\nNEXT Next",
        }),
      ).rejects.toThrow(
        createSanyError(
          errors.map((error) => ({ location: `${error[0]} of module M`, message: error[1] })),
        ),
      );
    },
  );

  it.each([
    [
      "CONSTANT c\nTHEOREM T == ASSUME TRUE PROVE LET K == INSTANCE P IN K!B = {1}",
      "E == (I3!T!2)'",
    ],
    [
      "CONSTANT c\nTHEOREM T == ASSUME LET K == INSTANCE P IN K!B = {1} PROVE TRUE",
      "E == (I3!T!1)'",
    ],
  ])(
    "levels a selection through an instance by a LET instance's implicit substitutes, as SANY does: %s",
    async (instanced, use) => {
      await expect(
        check({
          source: `---- MODULE M ----\nVARIABLE x\n---- MODULE P ----\nCONSTANT c\nB == {c}\n====\nN == INSTANCE P WITH c <- 1\n---- MODULE L ----\n${instanced}\n====\nI3 == INSTANCE L WITH c <- [](x = 1)\n${use}\nInit == x = 0\nNext == x' = x\n====`,
          config: "INIT Init\nNEXT Next",
        }),
      ).rejects.toThrow(
        createSanyError([
          { location: "line 13, col 6 to line 13, col 14 of module M", message: primed },
          {
            location: "line 12, col 1 to line 12, col 36 of module M",
            message: getSubstitutedError("c", 2),
          },
        ]),
      );
    },
  );

  it.each([
    [
      "CONSTANT c\nS == <<1, 2>>\nTHEOREM T == ASSUME TRUE PROVE LET K == INSTANCE P WITH e <- S!1 IN K!B = {1}",
      "E == (I3!T!2)'",
    ],
    [
      "CONSTANT c\nS == <<1, 2>>\nTHEOREM T == ASSUME LET K == INSTANCE P WITH e <- S!1 IN K!B = {1} PROVE TRUE",
      "E == (I3!T!1)'",
    ],
    [
      "CONSTANT c\nS(p) == <<p, 2>>\nTHEOREM T == ASSUME TRUE PROVE LET K == INSTANCE P WITH e <- S(1)!1 IN K!B = {1}",
      "E == (I3!T!2)'",
    ],
  ])(
    "levels a selection through an instance by a LET instance's implicit substitutes beside a selection it substitutes, as SANY does: %s",
    async (instanced, use) => {
      await expect(
        check({
          source: `---- MODULE M ----\nVARIABLE x\n---- MODULE P ----\nCONSTANT c, e\nB == {c}\n====\nN == INSTANCE P WITH c <- 1, e <- 1\n---- MODULE L ----\n${instanced}\n====\nI3 == INSTANCE L WITH c <- [](x = 1)\n${use}\nInit == x = 0\nNext == x' = x\n====`,
          config: "INIT Init\nNEXT Next",
        }),
      ).rejects.toThrow(
        createSanyError([
          { location: "line 14, col 6 to line 14, col 14 of module M", message: primed },
          {
            location: "line 13, col 1 to line 13, col 36 of module M",
            message: getSubstitutedError("c", 2),
          },
        ]),
      );
    },
  );

  it.each([
    [
      "CONSTANT c\nDef == \\A y \\in {1} : <<y, c>> = <<1, 1>>",
      "E == (I3!Def!(y')!1)'",
      "line 8, col 6 to line 8, col 21",
    ],
    [
      "CONSTANT c\nDef == \\E y \\in {1} : <<y, c>> = <<1, 1>>",
      "E == (I3!Def!(y')!1)'",
      "line 8, col 6 to line 8, col 21",
    ],
    [
      "CONSTANT c\nDef == {<<y, c>> : y \\in {1}}",
      "E == (I3!Def!(y'))'",
      "line 8, col 6 to line 8, col 19",
    ],
    [
      "CONSTANT c\nDef == \\A y \\in {1} : lab(y) :: <<y, c>> = <<1, 1>>",
      "E == (I3!Def!lab(y')!1)'",
      "line 8, col 6 to line 8, col 24",
    ],
  ])(
    "levels a selection through an instance by the names it binds, which the copy renames apart from a substitute, as SANY does: %s",
    async (instanced, use, location) => {
      await expect(
        check({
          source: `---- MODULE M ----\n---- MODULE L ----\n${instanced}\n====\nVARIABLE y\nI3 == INSTANCE L WITH c <- y\n${use}\nInit == y = 0\nNext == y' = y\n====`,
          config: "INIT Init\nNEXT Next",
        }),
      ).rejects.toThrow(
        createSanyError([{ location: `${location} of module M`, message: primed }]),
      );
    },
  );

  it.each([
    [
      "D(r) == ((x' = r) /\\ [](x = 1)) \\/ FALSE\nE == (D(1)!1)'",
      ["line 3, col 10 to line 3, col 30", "line 4, col 6 to line 4, col 14"],
    ],
    [
      "---- MODULE L ----\nVARIABLE v\nD(r) == ((v' = r) /\\ [](v = 1)) \\/ FALSE\n====\nI3 == INSTANCE L WITH v <- x\nE == (I3!D(1)!1)'",
      ["line 5, col 10 to line 5, col 30", "line 8, col 6 to line 8, col 17"],
    ],
  ])(
    "reports a level error in applying a selection with arguments of an expression with a level error, as SANY does: %s",
    async (definitions, locations) => {
      await expect(
        check({
          source: `---- MODULE M ----\nVARIABLE x\n${definitions}\nInit == x = 0\nNext == x' = x\n====`,
          config: "INIT Init\nNEXT Next",
        }),
      ).rejects.toThrow(
        createSanyError([
          {
            location: `${locations[0]} of module M`,
            message: "\\land has both temporal formula and action as arguments.",
          },
          { location: `${locations[1]} of module M`, message: primed },
        ]),
      );
    },
  );

  it.each([
    [
      "D == ((lab :: ((x' = 1) /\\ [](x = 1))) /\\ TRUE) \\/ FALSE\nE == (D!1)'",
      "line 3, col 16 to line 3, col 36",
    ],
    [
      "---- MODULE L ----\nVARIABLE v\nD == ((lab :: ((v' = 1) /\\ [](v = 1))) /\\ TRUE) \\/ FALSE\n====\nI3 == INSTANCE L WITH v <- x\nE0 == I3!D!1!1\nE == (I3!D!1)'",
      "line 5, col 16 to line 5, col 36",
    ],
    [
      "THEOREM T == ASSUME NEW CONSTANT q, ((lab :: ((x' = q) /\\ [](x = 1))) /\\ TRUE) PROVE TRUE\n<1>1. (T!2)' \\/ TRUE\n  OBVIOUS\n<1> QED",
      "line 3, col 47 to line 3, col 67",
    ],
  ])(
    "keeps the first level check of an expression around a label, which a selection checks again, as SANY does: %s",
    async (definitions, location) => {
      await expect(
        check({
          source: `---- MODULE M ----\nVARIABLE x\n${definitions}\nInit == x = 0\nNext == x' = x\n====`,
          config: "INIT Init\nNEXT Next",
        }),
      ).rejects.toThrow(
        createSanyError([
          {
            location: `${location} of module M`,
            message: "\\land has both temporal formula and action as arguments.",
          },
        ]),
      );
    },
  );

  it("reports a level error in priming a theorem's selection that definitions check before the theorem, as SANY does", async () => {
    await expect(
      check({
        source:
          "---- MODULE M ----\nVARIABLE x\nTHEOREM T == ((lab :: ((x' = 1) /\\ [](x = 1))) /\\ TRUE) \\/ FALSE\nE0 == T!1!1\nE == (T!1)'\nInit == x = 0\nNext == x' = x\n====",
        config: "INIT Init\nNEXT Next",
      }),
    ).rejects.toThrow(
      createSanyError([
        {
          location: "line 3, col 24 to line 3, col 44 of module M",
          message: "\\land has both temporal formula and action as arguments.",
        },
        { location: "line 5, col 6 to line 5, col 11 of module M", message: primed },
      ]),
    );
  });

  it.each([
    ["\\A y : l(y) :: (y' = q)", "T!l(x')", "line 4, col 7 to line 4, col 13"],
    ["\\A y : (y' = q)", "T!2!(x')", "line 4, col 7 to line 4, col 14"],
    ["\\A y : l(y) :: (ENABLED (y' = q))", "T!l(x')", "line 4, col 7 to line 4, col 13"],
    ["\\A y : l(y) :: (y = q)", "(T!l([](x = 1)))'", "line 4, col 8 to line 4, col 21"],
  ])(
    "reports a level error in applying a proof's selection of its goal's clause to arguments, as SANY does: %s",
    async (clause, step, location) => {
      await expect(
        check({
          source: `---- MODULE M ----\nVARIABLE x\nTHEOREM T == ASSUME NEW CONSTANT q, ${clause} PROVE TRUE\n<1>1. ${step}\n  OBVIOUS\n<1> QED\nInit == x = 0\nNext == x' = x\n====`,
          config: "INIT Init\nNEXT Next",
        }),
      ).rejects.toThrow(
        createSanyError([
          {
            location: `${location} of module M`,
            message:
              "Level error in applying operator LAMBDA:\nThe level of argument 1 exceeds the maximum level allowed by the operator.",
          },
        ]),
      );
    },
  );

  const assumptionError =
    "Level error: assumptions must be level 0 (Constant), \nbut this one has level 2.";
  it.each([
    [
      "CONSTANT c\nVARIABLE v",
      "D == LET D1 == (x')'\n          K == INSTANCE P WITH c <- (x')', v <- x\n          D2 == (x')'\n      IN TRUE",
      [
        ["line 9, col 16 to line 9, col 20", primed],
        ["line 11, col 17 to line 11, col 21", primed],
        ["line 10, col 37 to line 10, col 41", primed],
      ],
    ],
    [
      "CONSTANT c\nVARIABLE v\nLOCAL B == c",
      "D == LET D1 == (x')'\n          K == INSTANCE P WITH c <- (x')', v <- x\n          D2 == (x')'\n      IN TRUE",
      [
        ["line 10, col 16 to line 10, col 20", primed],
        ["line 12, col 17 to line 12, col 21", primed],
        ["line 11, col 37 to line 11, col 41", primed],
      ],
    ],
    [
      "CONSTANT c\nVARIABLE v",
      "D == LET D1 == (x')'\n          K == INSTANCE P WITH c <- (x')', v <- x\n          K2 == INSTANCE P WITH c <- (x'')', v <- x\n          D2 == (x')'\n      IN TRUE",
      [
        ["line 9, col 16 to line 9, col 20", primed],
        ["line 12, col 17 to line 12, col 21", primed],
        ["line 10, col 37 to line 10, col 41", primed],
        ["line 11, col 39 to line 11, col 41", primed],
      ],
    ],
    [
      "CONSTANT c\nVARIABLE v",
      "D == LET D1 == (x')'\n          K == INSTANCE P WITH c <- x, v <- (x')'\n          D2 == (x')'\n      IN TRUE",
      [
        ["line 9, col 16 to line 9, col 20", primed],
        ["line 11, col 17 to line 11, col 21", primed],
        ["line 10, col 45 to line 10, col 49", primed],
        [
          "line 10, col 11 to line 10, col 49",
          "Level error in instantiating module 'P':\nThe level of the expression or operator substituted for 'c' \nmust be at most 0.",
        ],
      ],
    ],
    [
      "CONSTANT c\nVARIABLE v",
      "THEOREM T == LET D1 == (x')'\n          K == INSTANCE P WITH c <- (x')', v <- x\n          D2 == (x')'\n      IN TRUE",
      [
        ["line 9, col 24 to line 9, col 28", primed],
        ["line 11, col 17 to line 11, col 21", primed],
        ["line 10, col 37 to line 10, col 41", primed],
      ],
    ],
    [
      "CONSTANT c\nVARIABLE v",
      "D1 == (x')'\nK == INSTANCE P WITH c <- (x')', v <- x\nD2 == (x')'",
      [
        ["line 9, col 7 to line 9, col 11", primed],
        ["line 11, col 7 to line 11, col 11", primed],
        ["line 10, col 27 to line 10, col 31", primed],
      ],
    ],
    [
      "CONSTANT c\nVARIABLE v\nTHEOREM B == c = 1",
      "D1 == (x')'\nTHEOREM T0 == (x')' = 1\nK == INSTANCE P WITH c <- (x')', v <- x\nTHEOREM T1 == (x')' = 1\nD2 == (x')'",
      [
        ["line 10, col 7 to line 10, col 11", primed],
        ["line 14, col 7 to line 14, col 11", primed],
        ["line 11, col 15 to line 11, col 19", primed],
        ["line 12, col 27 to line 12, col 31", primed],
        ["line 13, col 15 to line 13, col 19", primed],
      ],
    ],
    [
      "CONSTANT c\nVARIABLE v",
      "D1 == (x')'\nASSUME (x')' = 1\nK == INSTANCE P WITH c <- (x')', v <- x\nASSUME (x')' = 2\nD2 == (x')'",
      [
        ["line 9, col 7 to line 9, col 11", primed],
        ["line 13, col 7 to line 13, col 11", primed],
        ["line 10, col 8 to line 10, col 12", primed],
        ["line 10, col 1 to line 10, col 16", assumptionError],
        ["line 11, col 27 to line 11, col 31", primed],
        ["line 12, col 8 to line 12, col 12", primed],
        ["line 12, col 1 to line 12, col 16", assumptionError],
      ],
    ],
  ])(
    "level-checks an instance's substitutes with the first definition it instances, or else with the instance itself, as SANY does: %s",
    async (instancee, definitions, errors) => {
      await expect(
        check({
          source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\n---- MODULE P ----\n${instancee}\n====\nN == INSTANCE P WITH c <- 1, v <- x\n${definitions}\nInit == x = 0\nNext == x' = x\n====`,
          config: "INIT Init\nNEXT Next",
        }),
      ).rejects.toThrow(
        createSanyError(
          errors.map((error) => ({ location: `${error[0]} of module M`, message: error[1] })),
        ),
      );
    },
  );

  const getInstantiationError = (name: string, maximum: number) =>
    `Level error in instantiating module 'P':\nThe level of the expression or operator substituted for '${name}' \nmust be at most ${maximum}.`;
  it.each([
    [
      "CONSTANT c\nVARIABLE v\nB == c",
      "c <- 1, v <- x",
      "D == LET D1 == (x')'\n          K == INSTANCE P WITH v <- (x')', c <- (x'')'\n          D2 == (x')'\n      IN TRUE",
      [
        ["line 10, col 16 to line 10, col 20", primed],
        ["line 11, col 37 to line 11, col 41", primed],
        ["line 11, col 50 to line 11, col 52", primed],
        ["line 12, col 17 to line 12, col 21", primed],
      ],
    ],
    [
      "CONSTANT c\nVARIABLE v",
      "c <- 1, v <- x",
      "D == LET D1 == (x')'\n          K == INSTANCE P WITH v <- (x')', c <- (x'')'\n          D2 == (x')'\n      IN TRUE",
      [
        ["line 9, col 16 to line 9, col 20", primed],
        ["line 11, col 17 to line 11, col 21", primed],
        ["line 10, col 37 to line 10, col 41", primed],
        ["line 10, col 50 to line 10, col 52", primed],
      ],
    ],
    [
      "CONSTANT c\nVARIABLE v\nB == c",
      "c <- 1, v <- x",
      "D1 == (x')'\nK == INSTANCE P WITH v <- (x')', c <- (x'')'\nD2 == (x')'",
      [
        ["line 10, col 7 to line 10, col 11", primed],
        ["line 11, col 27 to line 11, col 31", primed],
        ["line 11, col 40 to line 11, col 42", primed],
        ["line 12, col 7 to line 12, col 11", primed],
      ],
    ],
    [
      "CONSTANT c\nVARIABLE v\nB == c",
      "c <- 1, v <- x",
      "VARIABLE v\nK == INSTANCE P WITH c <- (x'')', v <- (x')'",
      [
        ["line 11, col 40 to line 11, col 44", primed],
        ["line 11, col 28 to line 11, col 30", primed],
      ],
    ],
    [
      "CONSTANT c\nVARIABLE v\nCONSTANT d\nB == c",
      "c <- 1, v <- x, d <- 1",
      "K == INSTANCE P WITH v <- x', d <- x', c <- x'",
      [
        ["line 11, col 1 to line 11, col 46", getInstantiationError("v", 1)],
        ["line 11, col 1 to line 11, col 46", getInstantiationError("d", 0)],
        ["line 11, col 1 to line 11, col 46", getInstantiationError("c", 0)],
      ],
    ],
    [
      "CONSTANT c\nVARIABLE v\nCONSTANT d\nB == c",
      "c <- 1, v <- x, d <- 1",
      "VARIABLE c\nK == INSTANCE P WITH v <- x', d <- x'",
      [
        ["line 12, col 1 to line 12, col 37", getInstantiationError("c", 0)],
        ["line 12, col 1 to line 12, col 37", getInstantiationError("v", 1)],
        ["line 12, col 1 to line 12, col 37", getInstantiationError("d", 0)],
      ],
    ],
    [
      "CONSTANT c\nVARIABLE v\nCONSTANT d\nB == c",
      "c <- 1, v <- x, d <- 1",
      "VARIABLE d\nK == INSTANCE P WITH v <- x', c <- x'",
      [
        ["line 12, col 1 to line 12, col 37", getInstantiationError("d", 0)],
        ["line 12, col 1 to line 12, col 37", getInstantiationError("v", 1)],
        ["line 12, col 1 to line 12, col 37", getInstantiationError("c", 0)],
      ],
    ],
    [
      "CONSTANT c\nVARIABLE v\nCONSTANT d",
      "c <- 1, v <- x, d <- 1",
      "D == LET D1 == (x')'\n          K == INSTANCE P WITH v <- x', d <- x', c <- x'\n          D2 == (x')'\n      IN TRUE",
      [
        ["line 10, col 16 to line 10, col 20", primed],
        ["line 12, col 17 to line 12, col 21", primed],
        ["line 11, col 11 to line 11, col 56", getInstantiationError("v", 1)],
        ["line 11, col 11 to line 11, col 56", getInstantiationError("d", 0)],
        ["line 11, col 11 to line 11, col 56", getInstantiationError("c", 0)],
      ],
    ],
    [
      "CONSTANT c\nVARIABLE v\nCONSTANT d\nB == c",
      "c <- 1, v <- x, d <- 1",
      "K(d) == INSTANCE P WITH v <- x', c <- x'",
      [
        ["line 11, col 1 to line 11, col 40", getInstantiationError("v", 1)],
        ["line 11, col 1 to line 11, col 40", getInstantiationError("c", 0)],
      ],
    ],
  ])(
    "level-checks an instance's substitutes in SANY's order, the ones the instancer resolves first and then the others as written: %s",
    async (instancee, substitution, definitions, errors) => {
      await expect(
        check({
          source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\n---- MODULE P ----\n${instancee}\n====\nN == INSTANCE P WITH ${substitution}\n${definitions}\nInit == x = 0\nNext == x' = x\n====`,
          config: "INIT Init\nNEXT Next",
        }),
      ).rejects.toThrow(
        createSanyError(
          errors.map((error) => ({ location: `${error[0]} of module M`, message: error[1] })),
        ),
      );
    },
  );

  it.each([
    [
      "c, d",
      "c",
      "c, d",
      "K == INSTANCE P WITH v <- x",
      [{ line: 10, end: 27, names: ["d", "c"] }],
    ],
    [
      "ba, ab",
      "ab",
      "ab, ba",
      "K == INSTANCE P WITH v <- x",
      [{ line: 10, end: 27, names: ["ab", "ba"] }],
    ],
    [
      "zeta, a",
      "a",
      "zeta, a",
      "K == INSTANCE P WITH v <- x",
      [{ line: 10, end: 27, names: ["a", "zeta"] }],
    ],
    [
      "q, r, s, t",
      "q",
      "t, s, r, q",
      "K == INSTANCE P WITH v <- x",
      [{ line: 10, end: 27, names: ["t", "s", "r", "q"] }],
    ],
    [
      "Foo, Bar, Baz",
      "Foo",
      "Foo, Bar, Baz",
      "K == INSTANCE P WITH v <- x",
      [{ line: 10, end: 27, names: ["Bar", "Baz", "Foo"] }],
    ],
    [
      "c, d",
      "c",
      "c, d",
      "K == INSTANCE P WITH v <- x, d <- x'",
      [{ line: 10, end: 36, names: ["d", "c"] }],
    ],
    [
      "c, d",
      "c",
      "c, d",
      "K == INSTANCE P WITH v <- x\nL == INSTANCE P WITH v <- x, d <- x', c <- x'",
      [
        { line: 10, end: 27, names: ["d", "c"] },
        { line: 11, end: 45, names: ["d", "c"] },
      ],
    ],
  ])(
    "level-checks the substitutes for CONSTANT %s (B == %s, VARIABLE %s) in %j in the order of the instanced module's symbol table, as SANY does",
    async (constants, selected, variables, instances, expected) => {
      await expect(
        check({
          source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\n---- MODULE P ----\nCONSTANT ${constants}\nVARIABLE v\nB == ${selected}\n====\nVARIABLE ${variables}\n${instances}\nInit == x = 0\nNext == x' = x\n====`,
          config: "INIT Init\nNEXT Next",
        }),
      ).rejects.toThrow(
        createSanyError(
          expected.flatMap((instance) =>
            instance.names.map((name) => ({
              location: `line ${instance.line}, col 1 to line ${instance.line}, col ${instance.end} of module M`,
              message: getInstantiationError(name, 0),
            })),
          ),
        ),
      );
    },
  );

  it.each([
    ["D == LET K == INSTANCE P WITH v <- x IN TRUE", "line 5, col 10 to line 5, col 36"],
    ["THEOREM TRUE\n<1> K == INSTANCE P WITH v <- x\n<1> QED", "line 6, col 5 to line 6, col 31"],
    ["THEOREM TRUE\n<1> INSTANCE P WITH v <- x\n<1> QED", "line 6, col 5 to line 6, col 26"],
  ])(
    "level-checks the substitutes of the instance in %j in the order of the instanced module's symbol table, as SANY does",
    async (lines, range) => {
      await expect(
        check({
          source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nVARIABLE c, d\n${lines}\nInit == x = 0\nNext == x' = x\n====`,
          config: "INIT Init\nNEXT Next",
          loadModule: (name) =>
            name === "P"
              ? "---- MODULE P ----\nCONSTANT c, d\nVARIABLE v\nB == c\n===="
              : undefined,
        }),
      ).rejects.toThrow(
        createSanyError(
          ["d", "c"].map((name) => ({
            location: `${range} of module M`,
            message: getInstantiationError(name, 0),
          })),
        ),
      );
    },
  );

  it.each([
    [
      "CONSTANT c\nVARIABLE v",
      "E == TRUE /\\ TRUE\nD == LET D1 == (x')'\n          K == INSTANCE P WITH v <- (x')', c <- (x'')'\n          D2 == E!1\n      IN TRUE",
      [
        "line 10, col 16 to line 10, col 20",
        "line 11, col 37 to line 11, col 41",
        "line 11, col 50 to line 11, col 52",
      ],
    ],
    [
      "CONSTANT c\nVARIABLE v\nB == c",
      "D == LET D1 == (x')'\n          K == INSTANCE P WITH v <- (x')', c <- (x'')'\n          D2 == (x')'\n      IN K!B",
      [
        "line 10, col 16 to line 10, col 20",
        "line 11, col 37 to line 11, col 41",
        "line 11, col 50 to line 11, col 52",
        "line 12, col 17 to line 12, col 21",
      ],
    ],
    [
      "CONSTANT c\nVARIABLE v\nB == c",
      "D == LET K == INSTANCE P WITH v <- (x')', c <- (x'')'\n          K2 == INSTANCE P WITH c <- (x')', v <- (x'')'\n      IN K!B",
      [
        "line 10, col 36 to line 10, col 40",
        "line 10, col 49 to line 10, col 51",
        "line 11, col 38 to line 11, col 42",
        "line 11, col 51 to line 11, col 53",
      ],
    ],
  ])(
    "level-checks a LET instance's substitutes in SANY's order where the LET holds a selection: %s",
    async (instancee, definitions, locations) => {
      await expect(
        check({
          source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\n---- MODULE P ----\n${instancee}\n====\nN == INSTANCE P WITH c <- 1, v <- x\n${definitions}\nInit == x = 0\nNext == x' = x\n====`,
          config: "INIT Init\nNEXT Next",
        }),
      ).rejects.toThrow(
        createSanyError(
          locations.map((location) => ({ location: `${location} of module M`, message: primed })),
        ),
      );
    },
  );

  it.each([
    ["S2L(w)!1", 52],
    ["SL!1", 48],
    ["RW!lab", 50],
    ["S3(w)!lb!1", 54],
  ])(
    "constrains what a LET instance's selection substitutes for a constant mentions, as SANY does: %s",
    async (substitute, end) => {
      await expect(
        check({
          source: `---- MODULE M ----\nVARIABLE x\n---- MODULE L ----\nCONSTANT c\nVARIABLE w\nS2L(p) == <<p, 2>>\nSL == <<w, 2>>\nRW == lab :: w\nS3(p) == lb :: <<p, 2>>\nDL == LET K == INSTANCE P WITH e <- ${substitute}, v <- w IN TRUE\n====\nI3 == INSTANCE L WITH c <- 1, w <- x\nInit == x = 0\nNext == x' = x\n====`,
          config: "INIT Init\nNEXT Next",
          loadModule: (name) =>
            name === "P"
              ? "---- MODULE P ----\nCONSTANT c, e\nVARIABLE v\nTHEOREM PT == ASSUME e = e PROVE c = e\n===="
              : undefined,
        }),
      ).rejects.toThrow(
        createSanyError([
          {
            location: `line 10, col 11 to line 10, col ${end} of module M`,
            message: getInstantiationError("e", 0),
          },
          {
            location: "line 12, col 1 to line 12, col 36 of module M",
            message: getSubstitutedError("w", 0),
          },
        ]),
      );
    },
  );

  const getAssumptionError = (level: number) =>
    `Level error: assumptions must be level 0 (Constant), \nbut this one has level ${level}.`;
  it.each([
    [
      "NL0 == INSTANCE P WITH e <- x, v <- x",
      "line 10, col 1 to line 10, col 37",
      getInstantiationError("e", 0),
    ],
    [
      "D == LET K == INSTANCE P WITH e <- x, v <- x IN TRUE",
      "line 10, col 10 to line 10, col 44",
      getInstantiationError("e", 0),
    ],
    [
      "THEOREM TRUE\n<1> INSTANCE P WITH e <- x, v <- x\n<1> QED",
      "line 11, col 5 to line 11, col 34",
      getInstantiationError("e", 0),
    ],
    ["ASSUME x = 1", "line 10, col 1 to line 10, col 12", getAssumptionError(1)],
    ["D == x = 1\nASSUME D", "line 11, col 1 to line 11, col 8", getAssumptionError(1)],
  ])(
    "levels an enclosing module's variable in a nested module's %j, as SANY does",
    async (definitions, location, message) => {
      await expect(
        check({
          source: `---- MODULE M ----\nVARIABLE x\n---- MODULE P ----\nCONSTANT c, e\nVARIABLE v\nTHEOREM PT == ASSUME e = e PROVE c = e\n====\n---- MODULE L ----\nCONSTANT c\n${definitions}\n====\nI3 == INSTANCE L WITH c <- 1\nInit == x = 0\nNext == x' = x\n====`,
          config: "INIT Init\nNEXT Next",
        }),
      ).rejects.toThrow(createSanyError([{ location: `${location} of module M`, message }]));
    },
  );

  const checkInnerConstant = (outer: string, inner: string, substitute: string) =>
    check({
      source: `---- MODULE M ----\n${outer}VARIABLE x\nInit == x = 0\n---- MODULE L ----\n${inner}CONSTANT c\nE1 == FALSE\n====\nJ == INSTANCE L WITH c <- 0\nD == LET K == INSTANCE L WITH c <- ${substitute} IN K!E1\nNext == x' = x\n====`,
      config: "INIT Init\nNEXT Next",
      loadModule: (name) => (name === "N" ? "---- MODULE N ----\nND == []TRUE\n====" : undefined),
    });
  it.each(["[](x = 0)", "x' = x", "x"])(
    "accepts %j for the constant of an inner module after a state-level definition of the enclosing module, as SANY does",
    async (substitute) => {
      const result = await checkInnerConstant("", "", substitute);
      expect(result.status).toBe("success");
    },
  );

  it.each([
    ["EXTENDS N\n", "EXTENDS N\n", 11],
    ["", "LOCAL LD == x\n", 10],
  ])(
    "levels an inner module as nonconstant with %j around it and %j in it, as SANY does",
    async (outer, inner, line) => {
      await expect(checkInnerConstant(outer, inner, "x")).rejects.toThrow(
        createSanyError([
          {
            location: `line ${line}, col 10 to line ${line}, col 36 of module M`,
            message: getSubstitutedError("c", 0),
          },
        ]),
      );
    },
  );

  it.each([
    [
      "CONSTANT e\nVARIABLE v\nTHEOREM PT == ASSUME e = e PROVE c = e",
      "c",
      "NL0 == INSTANCE P WITH v <- 1, e <- 1",
      "c <- x",
      28,
      getSubstitutedError("c", 0),
    ],
    [
      "VARIABLE v\nLOCAL Be == e = e",
      "c, e",
      "NL0 == INSTANCE P WITH v <- 1",
      "c <- 1, e <- x",
      36,
      getSubstitutedError("e", 0),
    ],
  ])(
    "constrains the enclosing constants that the instanced %j reads, as SANY does",
    async (nested, constants, definitions, substitutions, end, message) => {
      await expect(
        check({
          source: `---- MODULE M ----\nVARIABLE x\nI3 == INSTANCE L WITH ${substitutions}\nInit == x = 0\nNext == x' = x\n====`,
          config: "INIT Init\nNEXT Next",
          loadModule: (name) =>
            name === "L"
              ? `---- MODULE L ----\nCONSTANT ${constants}\n---- MODULE P ----\n${nested}\n====\n${definitions}\n====`
              : undefined,
        }),
      ).rejects.toThrow(
        createSanyError([{ location: `line 3, col 1 to line 3, col ${end} of module M`, message }]),
      );
    },
  );

  const instanceP = "INSTANCE P WITH e <- [](x = 1), c <- 1, v <- x";
  it.each([
    [
      `THEOREM T == TRUE\n<1> DEFINE G == LET K == ${instanceP} IN ENABLED (K!PT!1)\n<1> QED`,
      4,
      [76, 91],
      [4, 21, 71],
    ],
    [
      `THEOREM T == TRUE\n<1>1. LET K == ${instanceP} IN ENABLED (K!PT!1)\n<1> QED`,
      4,
      [66, 81],
      [4, 11, 61],
    ],
    [
      `THEOREM T == ASSUME TRUE PROVE LET K == ${instanceP} IN ENABLED (K!PT!1)`,
      3,
      [91, 106],
      [3, 36, 86],
    ],
    [
      `THEOREM T == TRUE\n<1> K == ${instanceP}\n<1>1. ENABLED (K!PT!1)\n<1> QED`,
      5,
      [7, 22],
      [4, 5, 55],
    ],
  ])(
    "levels a clause selected from an instanced theorem through the instance's substitutions, as SANY does: %j",
    async (lines, line, columns, instance) => {
      await expect(
        check({
          source: `---- MODULE M ----\nVARIABLE x\n${lines}\nInit == x = 0\nNext == x' = x\n====`,
          config: "INIT Init\nNEXT Next",
          loadModule: (name) =>
            name === "P"
              ? "---- MODULE P ----\nCONSTANT c, e\nVARIABLE v\nTHEOREM PT == ASSUME e = e PROVE c = e\n===="
              : undefined,
        }),
      ).rejects.toThrow(
        createSanyError([
          {
            location: `line ${line}, col ${columns[0]} to line ${line}, col ${columns[1]} of module M`,
            message:
              "Level error in applying operator ENABLED:\nThe level of argument 1 exceeds the maximum level allowed by the operator.",
          },
          {
            location: `line ${instance[0]}, col ${instance[1]} to line ${instance[0]}, col ${instance[2]} of module M`,
            message: getInstantiationError("e", 0),
          },
        ]),
      );
    },
  );

  it("levels a clause selected from an unnamed proof instance's theorem through its substitutions, as SANY does", async () => {
    await expect(
      check({
        source: `---- MODULE M ----\nVARIABLE x\nTHEOREM T == TRUE\n<1> ${instanceP}\n<1>1. ENABLED (PT!2)\n<1> QED\nInit == x = 0\nNext == x' = x\n====`,
        config: "INIT Init\nNEXT Next",
        loadModule: (name) =>
          name === "P"
            ? "---- MODULE P ----\nCONSTANT c, e\nVARIABLE v\nTHEOREM PT == ASSUME e = e PROVE c = e\n===="
            : undefined,
      }),
    ).rejects.toThrow(
      createSanyError([
        {
          location: "line 4, col 5 to line 4, col 50 of module M",
          message: getInstantiationError("e", 0),
        },
        {
          location: "line 5, col 7 to line 5, col 20 of module M",
          message:
            "Level error in applying operator ENABLED:\nThe level of argument 1 exceeds the maximum level allowed by the operator.",
        },
      ]),
    );
  });

  it.each([
    "ASSUME LET K == INSTANCE P WITH e <- c IN K!PT!1 PROVE TRUE",
    "ASSUME TRUE PROVE LET K == INSTANCE P WITH e <- c IN K!PT!1",
    "ASSUME LET K == INSTANCE P WITH e <- c IN K!PT!2 PROVE TRUE",
  ])(
    "levels a theorem's clause selection inside an instanced module, as SANY does: %s",
    async (statement) => {
      await expect(
        check({
          source: `---- MODULE M ----\nVARIABLE x\n---- MODULE L ----\nCONSTANT c\nRL == ll :: (c = 1)\nTHEOREM T == ${statement}\n====\nINSTANCE L WITH c <- x\nASSUME T\nInit == x = 0\nNext == x' = x\n====`,
          config: "INIT Init\nNEXT Next",
          loadModule: (name) =>
            name === "P"
              ? "---- MODULE P ----\nCONSTANT c, e\nTHEOREM PT == ASSUME e = e PROVE c = e\nB == e = e\n===="
              : undefined,
        }),
      ).rejects.toThrow(
        createSanyError([
          {
            location: "line 9, col 1 to line 9, col 8 of module M",
            message: getAssumptionError(1),
          },
        ]),
      );
    },
  );

  it.each([
    ["ASSUME NEW z, c = 1 PROVE z = z", "INSTANCE L WITH c <- x\nASSUME T", 8],
    ["ASSUME NEW z, NEW w, c = 1 PROVE TRUE", "INSTANCE L WITH c <- x\nASSUME T", 8],
    ["ASSUME NEW z PROVE c = 1", "INSTANCE L WITH c <- x\nASSUME T", 8],
    ["ASSUME NEW z, ASSUME c = 1 PROVE TRUE PROVE TRUE", "INSTANCE L WITH c <- x\nASSUME T", 8],
    ["ASSUME NEW z \\in {c}, z = 1 PROVE TRUE", "INSTANCE L WITH c <- x\nASSUME T", 8],
    ["ASSUME NEW z, c = 1 PROVE z = z", "I == INSTANCE L WITH c <- x\nASSUME I!T", 10],
  ])(
    "levels every clause of the theorem %j, those after a NEW included, when %j reaches it, as SANY does",
    async (statement, lines, end) => {
      await expect(
        check({
          source: `---- MODULE M ----\nVARIABLE x\n---- MODULE L ----\nCONSTANT c\nTHEOREM T == ${statement}\n====\n${lines}\nInit == x = 0\nNext == x' = x\n====`,
          config: "INIT Init\nNEXT Next",
        }),
      ).rejects.toThrow(
        createSanyError([
          {
            location: `line 8, col 1 to line 8, col ${end} of module M`,
            message: getAssumptionError(1),
          },
        ]),
      );
    },
  );

  it.each([
    [
      "THEOREM TM == ASSUME (x = 1)' PROVE TRUE\nN == INSTANCE P WITH e <- TM!1\nEM == (N!Be)'",
      "line 5, col 7 to line 5, col 13",
    ],
    [
      "THEOREM TM == ASSUME (x = 1)' PROVE TRUE\nINSTANCE P WITH e <- TM!1\nEM == Be'",
      "line 5, col 7 to line 5, col 9",
    ],
    [
      "THEOREM TM == ASSUME (x = 1)' PROVE TRUE\nN(q) == INSTANCE P WITH e <- TM!1\nEM == (N(1)!Be)'",
      "line 5, col 7 to line 5, col 16",
    ],
    [
      "THEOREM TM == ASSUME (x = 1)' PROVE TRUE\nN == INSTANCE P WITH e <- ~TM!1\nEM == (N!Be)'",
      "line 5, col 7 to line 5, col 13",
    ],
    [
      "---- MODULE Q ----\nCONSTANT c\nTHEOREM TQ == ASSUME c = 1 PROVE c = 1\nSQ == <<c = 1, 2>>\nNQ1 == INSTANCE P WITH e <- TQ!1\n====\nI3 == INSTANCE Q WITH c <- (x = 1)'\nEM == (I3!NQ1!Be)'",
      "line 10, col 7 to line 10, col 18",
    ],
  ])(
    "levels an instance's substitute that selects a theorem's clause in %j, as SANY does",
    async (lines, range) => {
      await expect(
        check({
          source: `---- MODULE M ----\nVARIABLE x\n${lines}\nInit == x = 0\nNext == x' = x\n====`,
          config: "INIT Init\nNEXT Next",
          loadModule: (name) =>
            name === "P" ? "---- MODULE P ----\nCONSTANT e\nBe == e = e\n====" : undefined,
        }),
      ).rejects.toThrow(
        createSanyError([
          {
            location: `${range} of module M`,
            message:
              "Level error in applying operator ':\nThe level of argument 1 exceeds the maximum level allowed by the operator.",
          },
        ]),
      );
    },
  );

  it.each([
    ["e <- (TM!1 /\\ q)\nEM == (N(1)!Be)'", "line 5, col 7 to line 5, col 16"],
    ["e <- IF q THEN TM!1 ELSE TRUE\nEM == (N(TRUE)!Be)'", "line 5, col 7 to line 5, col 19"],
  ])(
    "levels a substitute that names the instance's parameter and selects a theorem's clause in %j, as SANY does",
    async (lines, range) => {
      await expect(
        check({
          source: `---- MODULE M ----\nVARIABLE x\nTHEOREM TM == ASSUME (x = 1)' PROVE TRUE\nN(q) == INSTANCE P WITH ${lines}\nInit == x = 0\nNext == x' = x\n====`,
          config: "INIT Init\nNEXT Next",
          loadModule: (name) =>
            name === "P" ? "---- MODULE P ----\nCONSTANT e\nBe == e = e\n====" : undefined,
        }),
      ).rejects.toThrow(
        createSanyError([
          {
            location: `${range} of module M`,
            message:
              "Level error in applying operator ':\nThe level of argument 1 exceeds the maximum level allowed by the operator.",
          },
        ]),
      );
    },
  );

  it("levels an assumption whose substitute names the instance's parameter and selects a theorem's clause, as SANY does", async () => {
    await expect(
      check({
        source:
          "---- MODULE M ----\nVARIABLE x\nTHEOREM TM == ASSUME (x = 1)' PROVE TRUE\nN(q) == INSTANCE P WITH e <- <<TM!1, q>>\nASSUME N(1)!Be\nInit == x = 0\nNext == x' = x\n====",
        config: "INIT Init\nNEXT Next",
        loadModule: (name) =>
          name === "P" ? "---- MODULE P ----\nCONSTANT e\nBe == e = e\n====" : undefined,
      }),
    ).rejects.toThrow(
      createSanyError([
        {
          location: "line 5, col 1 to line 5, col 14 of module M",
          message: getAssumptionError(2),
        },
      ]),
    );
  });

  it.each([
    [
      "<1> K == INSTANCE P WITH e <- [](x = 1)\n<1>1. ENABLED (K!J!QT!1)",
      [
        ["line 5, col 7 to line 5, col 24", "ENABLED"],
        ["line 4, col 5 to line 4, col 39", "P", "e"],
      ],
    ],
    [
      "<1> INSTANCE P WITH e <- [](x = 1)\n<1>1. ENABLED (J!QT!1)",
      [
        ["line 4, col 5 to line 4, col 34", "P", "e"],
        ["line 5, col 7 to line 5, col 22", "ENABLED"],
      ],
    ],
    [
      "<1> K == INSTANCE Q WITH f <- [](x = 1)\n<1>1. ENABLED (K!QT!lab)",
      [
        ["line 5, col 7 to line 5, col 24", "ENABLED"],
        ["line 4, col 5 to line 4, col 39", "Q", "f"],
      ],
    ],
    [
      "<1> K(pp) == INSTANCE Q WITH f <- pp\n<1>1. ENABLED (K([](x = 1))!QT!1)",
      [["line 5, col 16 to line 5, col 32", "LAMBDA"]],
    ],
  ])(
    "levels a clause selected through a proof step's instance in %j, as SANY does",
    async (lines, expected) => {
      await expect(
        check({
          source: `---- MODULE M ----\nVARIABLE x\nTHEOREM TRUE\n${lines}\n<1> QED\nInit == x = 0\nNext == x' = x\n====`,
          config: "INIT Init\nNEXT Next",
          loadModule: (name) =>
            name === "P"
              ? "---- MODULE P ----\nCONSTANT e\nJ == INSTANCE Q WITH f <- e\n===="
              : name === "Q"
                ? "---- MODULE Q ----\nCONSTANT f\nTHEOREM QT == ASSUME f = f, lab :: (f # 1) PROVE TRUE\nTHEOREM NT == ASSUME NEW y, f = y PROVE f = f\n===="
                : undefined,
        }),
      ).rejects.toThrow(
        createSanyError(
          expected.map((error) => ({
            location: `${error[0]} of module M`,
            message:
              error.length === 3
                ? `Level error in instantiating module '${error[1]}':\nThe level of the expression or operator substituted for '${error[2]}' \nmust be at most 2.`
                : `Level error in applying operator ${error[1]}:\nThe level of argument 1 exceeds the maximum level allowed by the operator.`,
          })),
        ),
      );
    },
  );

  it.each([
    [
      "N == INSTANCE P WITH e <- [](x = 1)\nTHEOREM T == ASSUME TRUE PROVE ENABLED (N!PT!1)",
      [
        ["line 5, col 32 to line 5, col 47", "ENABLED"],
        ["line 4, col 1 to line 4, col 35", "P", "e"],
      ],
    ],
    [
      "N == INSTANCE P WITH e <- [](x = 1)\nTHEOREM T == ASSUME TRUE PROVE ENABLED (N!PT!lab)",
      [
        ["line 5, col 32 to line 5, col 49", "ENABLED"],
        ["line 4, col 1 to line 4, col 35", "P", "e"],
      ],
    ],
    [
      "N == INSTANCE P WITH e <- [](x = 1)\nTHEOREM T == ASSUME ENABLED (N!PT!1) PROVE TRUE",
      [
        ["line 5, col 21 to line 5, col 36", "ENABLED"],
        ["line 4, col 1 to line 4, col 35", "P", "e"],
      ],
    ],
    [
      "INSTANCE P WITH e <- [](x = 1)\nTHEOREM T == ASSUME TRUE PROVE ENABLED (PT!1)",
      [
        ["line 5, col 32 to line 5, col 45", "ENABLED"],
        ["line 4, col 1 to line 4, col 30", "P", "e"],
      ],
    ],
    [
      "N(q) == INSTANCE P WITH e <- q\nTHEOREM T == ASSUME TRUE PROVE ENABLED (N([](x = 1))!PT!1)",
      [["line 5, col 41 to line 5, col 57", "LAMBDA"]],
    ],
  ])(
    "levels a theorem's clause selected through a module's instance in %j, as SANY does",
    async (lines, expected) => {
      await expect(
        check({
          source: `---- MODULE M ----\nVARIABLE x\nCONSTANT c\n${lines}\nInit == x = 0\nNext == x' = x\n====`,
          config: "INIT Init\nNEXT Next",
          loadModule: (name) =>
            name === "P"
              ? "---- MODULE P ----\nCONSTANT c, e\nTHEOREM PT == ASSUME e = e, lab :: (e # 1) PROVE c = e\n===="
              : undefined,
        }),
      ).rejects.toThrow(
        createSanyError(
          expected.map((error) => ({
            location: `${error[0]} of module M`,
            message:
              error.length === 3
                ? `Level error in instantiating module '${error[1]}':\nThe level of the expression or operator substituted for '${error[2]}' \nmust be at most 2.`
                : `Level error in applying operator ${error[1]}:\nThe level of argument 1 exceeds the maximum level allowed by the operator.`,
          })),
        ),
      );
    },
  );

  it.each([
    [
      "INSTANCE L WITH c <- x\nASSUME T",
      [
        [
          "line 9, col 1 to line 9, col 8",
          "Level error: assumptions must be level 0 (Constant), \nbut this one has level 1.",
        ],
      ],
    ],
    [
      "INSTANCE L WITH c <- [](x = 1)\nD == ENABLED T",
      [
        [
          "line 9, col 6 to line 9, col 14",
          "Level error in applying operator ENABLED:\nThe level of argument 1 exceeds the maximum level allowed by the operator.",
        ],
        [
          "line 8, col 1 to line 8, col 30",
          "Level error in instantiating module 'L':\nThe level of the expression or operator substituted for 'c' \nmust be at most 2.",
        ],
      ],
    ],
  ])(
    "levels a theorem that selects a clause through its module's instance when %j reaches it, as SANY does",
    async (lines, expected) => {
      await expect(
        check({
          source: `---- MODULE M ----\nVARIABLE x\n---- MODULE L ----\nCONSTANT c\nN == INSTANCE P WITH e <- c\nTHEOREM T == ASSUME TRUE PROVE N!PT!1\n====\n${lines}\nInit == x = 0\nNext == x' = x\n====`,
          config: "INIT Init\nNEXT Next",
          loadModule: (name) =>
            name === "P"
              ? "---- MODULE P ----\nCONSTANT c, e\nTHEOREM PT == ASSUME e = e, lab :: (e # 1) PROVE c = e\n===="
              : undefined,
        }),
      ).rejects.toThrow(
        createSanyError(
          expected.map((error) => ({ location: `${error[0]} of module M`, message: error[1] })),
        ),
      );
    },
  );

  // Deviation from SANY: it reports only the first row, since ThmOrAssumpDefNode#levelCheck never sets a theorem's weights.
  it.each([
    ["D == c = 1", "ASSUME I(x)!D", "line 8, col 1 to line 8, col 13"],
    ["THEOREM T == ASSUME c = 1 PROVE TRUE", "ASSUME I(x)!T", "line 8, col 1 to line 8, col 13"],
    ["THEOREM T == c = 1", "ASSUME I(x)!T", "line 8, col 1 to line 8, col 13"],
    [
      "THEOREM T == ASSUME NEW z, c = 1 PROVE z = z",
      "ASSUME I(x)!T",
      "line 8, col 1 to line 8, col 13",
    ],
    [
      "THEOREM T == ASSUME c = 1, NEW z PROVE z = z",
      "ASSUME I(x)!T",
      "line 8, col 1 to line 8, col 13",
    ],
    [
      "THEOREM T == ASSUME c = 1 PROVE TRUE",
      "D == I(x)!T\nASSUME D",
      "line 9, col 1 to line 9, col 8",
    ],
  ])(
    "levels %j applied through a parameterized instance by its argument in %j",
    async (lines, use, range) => {
      await expect(
        check({
          source: `---- MODULE M ----\nVARIABLE x\n---- MODULE L ----\nCONSTANT c\n${lines}\n====\nI(p) == INSTANCE L WITH c <- p\n${use}\nInit == x = 0\nNext == x' = x\n====`,
          config: "INIT Init\nNEXT Next",
        }),
      ).rejects.toThrow(
        createSanyError([
          {
            location: `${range} of module M`,
            message:
              "Level error: assumptions must be level 0 (Constant), \nbut this one has level 1.",
          },
        ]),
      );
    },
  );

  it("levels an assumption that reaches an instance's substitute selecting a theorem's clause, as SANY does", async () => {
    await expect(
      check({
        source:
          "---- MODULE M ----\nVARIABLE x\nTHEOREM TM == ASSUME (x = 1)' PROVE TRUE\nN == INSTANCE P WITH e <- TM!1\nASSUME N!Be\nInit == x = 0\nNext == x' = x\n====",
        config: "INIT Init\nNEXT Next",
        loadModule: (name) =>
          name === "P" ? "---- MODULE P ----\nCONSTANT e\nBe == e = e\n====" : undefined,
      }),
    ).rejects.toThrow(
      createSanyError([
        {
          location: "line 5, col 1 to line 5, col 11 of module M",
          message: getAssumptionError(2),
        },
      ]),
    );
  });

  it("checks a label selected from a step's statement, as SANY does", async () => {
    const exceeds = "The level of argument 1 exceeds the maximum level allowed by the operator.";
    await expect(
      check({
        source:
          "---- MODULE M ----\nVARIABLE x\nB == \\E b \\in {x'} : b\nTHEOREM TRUE\n<1>1. s :: (B /\\ [](x = 1))\n  <2>1. (<1>1!s)'\n    OBVIOUS\n  <2> QED\n<1>2. (<1>1!s)'\n  OBVIOUS\n<1> D == ENABLED (<1>1!s)\n<1>3. t :: ([](x = 1))\n  OBVIOUS\n<1> QED BY (<1>3!t)'\nInit == x = 0\nNext == x' = x\n====",
        config: "INIT Init\nNEXT Next",
      }),
    ).rejects.toThrow(
      createSanyError([
        {
          location: "line 5, col 13 to line 5, col 26 of module M",
          message: "\\land has both temporal formula and action as arguments.",
        },
        {
          location: "line 6, col 9 to line 6, col 17 of module M",
          message: `Level error in applying operator ':\n${exceeds}`,
        },
        {
          location: "line 9, col 7 to line 9, col 15 of module M",
          message: `Level error in applying operator ':\n${exceeds}`,
        },
        {
          location: "line 11, col 10 to line 11, col 25 of module M",
          message: `Level error in applying operator ENABLED:\n${exceeds}`,
        },
        {
          location: "line 14, col 12 to line 14, col 20 of module M",
          message: `Level error in applying operator ':\n${exceeds}`,
        },
      ]),
    );
  });

  it("reports no level error inside an expression selected through an instance, as SANY does", async () => {
    await expect(
      check({
        source:
          "---- MODULE M ----\nVARIABLE x\n---- MODULE In ----\nVARIABLE v\nT == t :: (v' = 1)\nTHEOREM U == u :: (v' = 1)\n====\nI == INSTANCE In WITH v <- x'\nE == I!T!t\nF == I!U!u\nInit == x = 0\nNext == x' = x\n====",
        config: "INIT Init\nNEXT Next",
      }),
    ).rejects.toThrow(
      createSanyError([
        {
          location: "line 8, col 1 to line 8, col 29 of module M",
          message:
            "Level error in instantiating module 'In':\nThe level of the expression or operator substituted for 'v' \nmust be at most 1.",
        },
      ]),
    );
  });

  it("reports an error in instantiating a module before a constant the configuration leaves out, like TLC", async () => {
    await expect(
      check({
        source:
          "---- MODULE M ----\nVARIABLE x\nCONSTANT K\n---- MODULE Inner ----\nCONSTANT c\nASSUME c = {}\n====\nI == INSTANCE Inner WITH c <- [](x = 0)\nInit == x = 0\nNext == x' = x\n====",
        config: "INIT Init\nNEXT Next",
      }),
    ).rejects.toThrow("Level error in instantiating module 'Inner':");
  });

  const getParameterizedInstance = (definition: string) =>
    `---- MODULE M ----\nVARIABLE x\n---- MODULE Inner ----\nVARIABLE y\nOp(a) == <<a, y>>\n====\nI(a) == INSTANCE Inner WITH y <- a\nF(G(_, _)) == G(1, 2)\n${definition}\nInit == x = 0\nNext == x' = x\n====`;

  it("passes an operator of a parameterized instance as an operator argument, like SANY", async () => {
    const result = await check({
      source: getParameterizedInstance("X == F(I!Op)"),
      config: "INIT Init\nNEXT Next",
    });
    expect(result.status).toBe("success");
  });

  it.each([
    ["X == I!Op", 9],
    ["X == I!Op(1)", 12],
  ])("rejects %s without the arguments of the instance, like SANY", async (definition, end) => {
    await expect(
      check({ source: getParameterizedInstance(definition), config: "INIT Init\nNEXT Next" }),
    ).rejects.toThrow(
      createSemanticError("The operator I requires 1 arguments.", {
        module: "M",
        start: { line: 9, column: 6 },
        end: { line: 9, column: end },
      }),
    );
  });

  const checkLetInstance = (inner: string, definitions: string) =>
    check({
      source: `---- MODULE M ----\nVARIABLE x\nF(b) == b'\n${definitions}\nInit == x = 0\nNext == x' = x\n====`,
      config: "INIT Init\nNEXT Next",
      loadModule: (name) =>
        name === "Inner" ? `---- MODULE Inner ----\n${inner}\n====` : undefined,
    });

  it.each([
    [
      "CONSTANT C(_), k\nASSUME C(k)",
      "D(Op(_), a) == LET I == INSTANCE Inner WITH C <- Op, k <- a IN TRUE\nE == D(F, x')",
      13,
    ],
    [
      "CONSTANT C(_, _), k, j\nASSUME C(k, j)",
      "G(p, q) == p' /\\ q\nD(Op(_, _), a, b) == LET I == INSTANCE Inner WITH C <- Op, k <- a, j <- b IN TRUE\nE == D(G, x', x)",
      16,
    ],
  ])(
    "rejects an argument above the level a LET instance of %j allows in %j, like SANY",
    async (inner, definitions, end) => {
      const line = definitions.split("\n").length + 3;
      await expect(checkLetInstance(inner, definitions)).rejects.toThrow(
        createSanyError([
          {
            location: `line ${line}, col 6 to line ${line}, col ${end} of module M`,
            message:
              "Level error in applying operator D:\nThe level of argument 2 exceeds the maximum level allowed by the operator.",
          },
        ]),
      );
    },
  );

  const getLeibnizError = (line: number, end: number) => ({
    location: `line ${line}, col 6 to line ${line}, col ${end} of module M`,
    message: "Error in instantiating module 'Inner':\n A non-Leibniz operator substituted for 'C'.",
  });

  it("rejects an argument above the level a LET instance allows in D(C(_), k) == LET I == INSTANCE Inner IN TRUE like SANY, and the non-Leibniz operator passed for C", async () => {
    await expect(
      checkLetInstance(
        "CONSTANT C(_), k\nX == C(k)",
        "D(C(_), k) == LET I == INSTANCE Inner IN TRUE\nE == D(F, x')",
      ),
    ).rejects.toThrow(
      createSanyError([
        {
          location: "line 5, col 6 to line 5, col 13 of module M",
          message:
            "Level error in applying operator D:\nThe level of argument 2 exceeds the maximum level allowed by the operator.",
        },
        getLeibnizError(5, 13),
      ]),
    );
  });

  it.each([
    ["D(Op(_), a) == LET I == INSTANCE Inner WITH C <- Op, k <- a IN TRUE\nE == D(F, x)", 12],
    ["D(Op(_), a) == LET I(p) == INSTANCE Inner WITH C <- Op, k <- p IN TRUE\nE == D(F, x')", 13],
  ])(
    "rejects only the non-Leibniz operator passed for C in %j, which SANY accepts",
    async (definitions, end) => {
      await expect(checkLetInstance("CONSTANT C(_), k\nX == C(k)", definitions)).rejects.toThrow(
        createSanyError([getLeibnizError(5, end)]),
      );
    },
  );

  describe("levels an operator that a Java override replaces by its source definition, like SANY", () => {
    const checkWithTlcSource = async (definitions: string) => {
      const printed: string[] = [];
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS TLC\nVARIABLE x\n${definitions}\nInit == x = 0\nNext == x' = x\n====`,
        config: "INIT Init\nNEXT Next",
        loadModule: (name) => (name === "TLC" ? SANY_STANDARD_MODULES.get("TLC") : undefined),
        onPrint: (text) => printed.push(text),
      });
      return { result, printed };
    };

    it.each([
      ["PrintT(I!Op)", ["1"]],
      ["Print(I!Op, TRUE)", ["1  TRUE"]],
      ["Assert(TRUE, I!Op)", []],
      ["TLCSet(I!Op, 0)", []],
      ["TLCSet(1, 0) /\\ TLCGet(I!Op) = 0", []],
    ])(
      "accepts ASSUME %s, whose source definition ignores the level 1 argument",
      async (assumption, printed) => {
        const checked = await checkWithTlcSource(
          `---- MODULE Inner ----\nVARIABLE k\nOp == k\n====\nI == INSTANCE Inner WITH k <- 1\nASSUME ${assumption}`,
        );
        expect([
          checked.result.status,
          checked.result.generatedStates,
          checked.result.distinctStates,
          checked.printed,
        ]).toEqual(["success", 2, 1, printed]);
      },
    );

    it("evaluates ASSUME PrintT(x) and reports the variable as TLC does", async () => {
      const checked = await checkWithTlcSource("ASSUME PrintT(x)");
      expect([
        checked.result.status,
        checked.result.violation?.name,
        checked.result.violation?.message,
      ]).toEqual([
        "assumption-violation",
        "line 4, col 8 to line 4, col 16 of module M",
        "In evaluation, the identifier x is either undefined or not an operator.\nline 4, col 15 to line 4, col 15 of module M",
      ]);
    });

    it.each([
      [
        "I == INSTANCE Inner WITH c <- x\nASSUME I!Op",
        "line 10, col 8 to line 10, col 11",
        "line 9, col 31 to line 9, col 31",
      ],
      [
        "INSTANCE Inner WITH c <- x\nASSUME Op",
        "line 10, col 8 to line 10, col 9",
        "line 9, col 26 to line 9, col 26",
      ],
    ])(
      "evaluates %j, whose instanced definition applies PrintT to the variable, as TLC does",
      async (instance, assumption, identifier) => {
        const checked = await checkWithTlcSource(
          `---- MODULE Inner ----\nEXTENDS TLC\nCONSTANT c\nOp == PrintT(c)\n====\n${instance}`,
        );
        expect([
          checked.result.status,
          checked.result.violation?.name,
          checked.result.violation?.message,
        ]).toEqual([
          "assumption-violation",
          `${assumption} of module M`,
          `In evaluation, the identifier x is either undefined or not an operator.\n${identifier} of module M`,
        ]);
      },
    );
  });
});

describe("read the level bound of a long chain of calls, as TLC does", () => {
  const getChain = (length: number, bound: number) =>
    [
      "---- MODULE Chain ----",
      "EXTENDS Naturals",
      "VARIABLE x",
      "D1(a) == a",
      ...Array.from(
        { length: length - 1 },
        (_value, index) => `D${index + 2}(a) == IF a = 0 THEN 0 ELSE D${index + 1}(a)`,
      ),
      `Init == x = D${length}(0)`,
      "Next == UNCHANGED x",
      "Spec == Init /\\ [][Next]_x",
      `Bounded == x = ${bound}`,
      "====",
    ].join("\n");
  const checkChain = (bound: number) =>
    check({
      source: getChain(1000, bound),
      config: "SPECIFICATION Spec\nINVARIANT Bounded",
      onPrint: () => {},
    });

  it("agrees with TLC on a chain of 1,000 calls", async () => {
    expect(await checkChain(0)).toMatchObject({ status: "success", distinctStates: 1 });
  });

  it("rejects another result", async () => {
    expect(await checkChain(1)).toMatchObject({
      status: "invariant-violation",
      violation: { name: "Bounded" },
    });
  });
});

describe("levels the constant definitions before a prepared module's other units as the full checks do", () => {
  const checkPrepared = (assumption: string) => {
    const text = `---- MODULE Tree ----\nEXTENDS Naturals\nInc(a) == a + 1\nTwice(a) == LET b == Inc(a) IN Inc(b)\nVARIABLE x\nInit == x = Twice(0)\nNext == x' = IF x < 6 THEN Twice(x) ELSE x\nASSUME ${assumption}\n====`;
    return check({
      source: "---- MODULE M ----\nEXTENDS Tree\n====",
      config: "INIT Init\nNEXT Next",
      preparedModules: [
        { name: "Tree", text, tokens: [], module: parseModule(text), levels: undefined },
      ],
    });
  };

  it("checks the steps that apply them", async () => {
    const result = await checkPrepared("Twice(1) = 3");
    expect([result.status, result.distinctStates]).toEqual(["success", 3]);
  });

  it("gives their applications the levels of their arguments", async () => {
    await expect(checkPrepared("Twice(x) = 2")).rejects.toThrow(
      "Level error: assumptions must be level 0 (Constant), \nbut this one has level 1.",
    );
  });
});

describe("resolves the subexpressions of a prepared module's definitions after its plain ones", () => {
  const checkPrepared = (assumption: string) => {
    const text = `---- MODULE Tree ----\nEXTENDS Naturals\nInc(a) == a + 1\nBoth == Inc(1) = 2 /\\ Inc(2) = 4\nFirst == Both!1\nVARIABLE x\nInit == x = 0\nNext == UNCHANGED x\nASSUME ${assumption}\n====`;
    return check({
      source: "---- MODULE M ----\nEXTENDS Tree\n====",
      config: "INIT Init\nNEXT Next",
      preparedModules: [
        { name: "Tree", text, tokens: [], module: parseModule(text), levels: undefined },
      ],
    });
  };

  it("checks an assumption that selects a conjunct", async () => {
    const result = await checkPrepared("First");
    expect([result.status, result.distinctStates]).toEqual(["success", 1]);
  });

  it("rejects one that holds the other conjunct", async () => {
    expect((await checkPrepared("Both")).status).toBe("assumption-violation");
  });
});

describe("levels a prepared module's constant definitions up to one that passes an operator as the full checks do", () => {
  const checkPrepared = (assumption: string) => {
    const library = "---- MODULE Library ----\nEXTENDS Naturals\nInc(a) == a + 1\n====";
    const text = `---- MODULE Tree ----\nEXTENDS Library\nTwice(a) == LET b == Inc(a) IN Inc(b)\nApplyTo(F(_), a) == F(a)\nThrice(a) == Inc(ApplyTo(Twice, a))\nVARIABLE x\nInit == x = Thrice(0)\nNext == x' = IF x < 9 THEN Thrice(x) ELSE x\nASSUME ${assumption}\n====`;
    return check({
      source: "---- MODULE M ----\nEXTENDS Tree\n====",
      config: "INIT Init\nNEXT Next",
      preparedModules: [
        {
          name: "Library",
          text: library,
          tokens: [],
          module: parseModule(library),
          levels: undefined,
        },
        { name: "Tree", text, tokens: [], module: parseModule(text), levels: undefined },
      ],
    });
  };

  it("checks the steps that apply them and those after them", async () => {
    const result = await checkPrepared("ApplyTo(Twice, 1) = 3");
    expect([result.status, result.distinctStates]).toEqual(["success", 3]);
  });

  it("gives the applications of those after them the levels of their arguments", async () => {
    await expect(checkPrepared("Thrice(x) = 3")).rejects.toThrow(
      "Level error: assumptions must be level 0 (Constant), \nbut this one has level 1.",
    );
  });
});
