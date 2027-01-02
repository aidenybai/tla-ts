import { describe, expect, it } from "vite-plus/test";
import { check, TlaSyntaxError } from "../../src";
import { createSanyError, type SanyError } from "../../src/errors";

describe("name resolution matches SANY", () => {
  const checkNames = (source: string) =>
    check({
      source: `---- MODULE M ----\n${source}\nVARIABLE x\nInit == x = 0\nNext == x' = x\n====`,
      config: "INIT Init\nNEXT Next",
    });

  it("fails to parse a spec that imports a module it cannot find, such as Strings", async () => {
    await expect(checkNames("EXTENDS Strings")).rejects.toThrow(
      createSanyError(
        [
          {
            location: "In module M",
            message: "Cannot find source file for module Strings imported in module M.",
          },
        ],
        { isFatal: true },
      ),
    );
    await expect(checkNames("N == INSTANCE Nowhere")).rejects.toThrow(
      createSanyError(
        [
          {
            location: "In module M",
            message: "Cannot find source file for module Nowhere imported in module M.",
          },
        ],
        { isFatal: true },
      ),
    );
  });

  it.each([
    "---- MODULE Inner ----\nEXTENDS Zq\n====\nI == INSTANCE Zq",
    "I == INSTANCE Zq\n---- MODULE Inner ----\nEXTENDS Zq\n====",
  ])(
    "names the inner module that extends a missing module its parent instantiates in %s",
    async (source) => {
      await expect(checkNames(source)).rejects.toThrow(
        createSanyError(
          [
            {
              location: "In module Inner",
              message: "Cannot find source file for module Zq imported in module Inner.",
            },
          ],
          { isFatal: true },
        ),
      );
    },
  );

  it("fails to parse an EXTENDS of a name that is not an identifier", async () => {
    await expect(checkNames("EXTENDS)Sequences")).rejects.toThrow("line 2, column 8");
    await expect(checkNames("EXTENDS +, Sequences")).rejects.toThrow("line 2, column 9");
  });

  it("reports a parse error in an extended module before a module after it that is missing", async () => {
    const result = check({
      source: "---- MODULE M ----\nEXTENDS Broken, Missing\n====",
      config: "",
      loadModule: (name) =>
        name === "Broken" ? "---- MODULE Broken ----\nBad == [a/b |-> 1]\n====" : undefined,
    });
    await expect(result).rejects.toThrow(
      createSanyError(
        [
          {
            location: "In module Broken",
            message: "Could not parse module Broken from file Broken.tla",
          },
        ],
        {
          isFatal: true,
          parseError: [
            "***Parse Error***",
            'Encountered "|->" at line 2, column 13 and token "b" ',
            "",
            "Residual stack trace follows:",
            "Some [] Form starting at line 2, column 8.",
            "ExtendableExpr starting at line 2, column 8.",
            "Expression starting at line 2, column 8.",
            "Definition starting at line 2, column 1.",
            "Module body starting at line 2, column 1.",
            "",
          ].join("\n"),
        },
      ),
    );
  });

  it.each<[string, string, Record<string, string>, [string, string][]]>([
    [
      "every module's semantic errors",
      "EXTENDS A, B\nZ == Nope3",
      { A: "X == Nope1", B: "EXTENDS A\nY == Nope2" },
      [
        ["line 2, col 6 to line 2, col 10 of module A", "Unknown operator: `Nope1'."],
        ["line 3, col 6 to line 3, col 10 of module B", "Unknown operator: `Nope2'."],
        ["line 3, col 6 to line 3, col 10 of module M", "Unknown operator: `Nope3'."],
      ],
    ],
    [
      "a module's level errors, and no level errors after a module's errors",
      "EXTENDS A, B\nVARIABLE w\nASSUME w = 1",
      { A: "VARIABLE v\nASSUME v = 1", B: "Y == Nope2" },
      [
        [
          "line 3, col 1 to line 3, col 12 of module A",
          "Level error: assumptions must be level 0 (Constant), \nbut this one has level 1.",
        ],
        ["line 2, col 6 to line 2, col 10 of module B", "Unknown operator: `Nope2'."],
      ],
    ],
    [
      "a module redefinition after a module's errors",
      "CONSTANT F\nINSTANCE A\nI == INSTANCE Inner2\n---- MODULE Inner2 ----\nD == F\n====\nJ == INSTANCE Inner2",
      { A: "F(a) == a\nH == 1" },
      [
        ["line 2, col 6 to line 2, col 6 of module Inner2", "Unknown operator: `F'."],
        [
          "line 2, col 1 to line 2, col 9 of module A",
          "Multiply-defined symbol 'F': this definition or declaration conflicts \nwith the one at line 2, col 10 to line 2, col 10 of module M.",
        ],
        [
          "line 5, col 1 to line 7, col 4 of module M",
          "Multiply-defined module 'Inner2': this definition or declaration conflicts \nwith the one at line 1, col 1 to line 3, col 4 of module Inner2.",
        ],
      ],
    ],
    [
      "an error that two modules make once",
      "EXTENDS B, C, Naturals\nZ == Nope3",
      { B: "EXTENDS C, Naturals", C: "CONSTANT Nat" },
      [
        [
          "line 14, col 1 to line 14, col 16 of module Naturals",
          "The definition of 'Nat' conflicts with \nits declaration at line 2, col 10 to line 2, col 12 of module C.",
        ],
        ["line 3, col 6 to line 3, col 10 of module M", "Unknown operator: `Nope3'."],
      ],
    ],
    [
      "the errors after an instance of a module with an unknown operator",
      "INSTANCE A WITH G <- {1}\nZ == Nope3",
      { A: "VARIABLE G\nK == Nope(G(1))" },
      [
        ["line 3, col 6 to line 3, col 9 of module A", "Unknown operator: `Nope'."],
        ["line 3, col 6 to line 3, col 10 of module M", "Unknown operator: `Nope3'."],
      ],
    ],
    [
      "the definitions of two instances of one name with different arities, keeping the first",
      "I == INSTANCE Inner\nI(a) == INSTANCE Inner\nX == I!Bar(3)",
      { Inner: "Foo == 2 = 2\nBar(b) == b = 3" },
      ["I!Foo", "I!Bar", "I"].map((name): [string, string] => [
        "line 3, col 1 to line 3, col 22 of module M",
        `Multiply-defined symbol '${name}': this definition or declaration conflicts \nwith the one at line 2, col 1 to line 2, col 19 of module M.`,
      ]),
    ],
    [
      "a definition between two LET instances of one name before the second instance's conflicts",
      "F == LET I(a) == INSTANCE Inner WITH c <- a\n         G == I!Foo\n         I == INSTANCE Inner WITH c <- 1\n     IN G",
      { Inner: "CONSTANT c\nFoo == c = 2\nBar(b) == b = c\nTHEOREM T == c = c" },
      [
        ["line 3, col 15 to line 3, col 19 of module M", "The operator I requires 1 arguments."],
        ...["I!Foo", "I!Bar", "I!T", "I"].map((name): [string, string] => [
          "line 4, col 10 to line 4, col 40 of module M",
          `Multiply-defined symbol '${name}': this definition or declaration conflicts \nwith the one at line 2, col 10 to line 2, col 43 of module M.`,
        ]),
      ],
    ],
    ...[
      ["EXTENDS Naturals", "Naturals", 36],
      ["EXTENDS Sequences", "Sequences", 66],
      ["INSTANCE Naturals", "Naturals", 36],
    ].map((entry): [string, string, Record<string, string>, [string, string][]] => [
      `an inner module named like a standard module after ${entry[0]}`,
      `${entry[0]}\n---- MODULE ${entry[1]} ----\n====`,
      {},
      [
        [
          "line 3, col 1 to line 4, col 4 of module M",
          `Multiply-defined module '${entry[1]}': this definition or declaration conflicts \nwith the one at line 1, col 1 to line ${entry[2]}, col 77 of module ${entry[1]}.`,
        ],
      ],
    ]),
  ])("reports %s like SANY", async (_title, source, modules, errors) => {
    await expect(
      check({
        source: `---- MODULE M ----\n${source}\n====`,
        config: "",
        loadModule: (name) =>
          modules[name] === undefined
            ? undefined
            : `---- MODULE ${name} ----\n${modules[name]}\n====`,
      }),
    ).rejects.toMatchObject({
      sany: { errors: errors.map((error) => ({ location: error[0], message: error[1] })) },
    });
  });

  it.each([
    ["an operator from a module that is not extended", "EXTENDS Naturals\nf == 1 :> 2"],
    ["an operator that a standard module only instantiates locally", "EXTENDS TLC\nf == 1 + 1"],
    ["a definition before it is defined", "EXTENDS Naturals\nf == g + 1\ng == 1"],
    ["an operator with the wrong number of arguments", "g(a) == a\nf == g(1, 2)"],
    ["a record with duplicate fields", "f == [a |-> 1, b |-> 2, a |-> 1]"],
    ["an expression as a fact in a HIDE", "THEOREM bar == <<1, 2>>\nUSE bar\nHIDE bar, TRUE"],
    [
      "a definition as a fact in a HIDE step",
      "foo == 1\nTHEOREM T == TRUE\n<1>1. HIDE foo\n<1> QED",
    ],
    [
      "a LET definition named after the recursive one it is in",
      "RECURSIVE F\nF == LET F == 2 IN F",
    ],
    ["an unknown operator in a theorem", "THEOREM Undefined"],
    ["an unknown operator in a proof step", "THEOREM TRUE\n<1>1. Undefined\n  OBVIOUS\n<1> QED"],
    ["a higher-order operator as an operator argument", "D(Op(_)) == Op(42)\nFoo == D(D)"],
    ["an expression as an operator argument", "D(Op(_)) == Op(42)\nFoo == D(1)"],
    ["an operator as an expression argument", "F(a) == a\nG(a) == a\nFoo == F(G)"],
    ["an operator argument with the wrong arity", "D(Op(_)) == Op(42)\nG(a, b) == a\nFoo == D(G)"],
    [
      "a NEW symbol after the proof of its step",
      "THEOREM TRUE\n<1>1. ASSUME NEW c PROVE c = c\n  OBVIOUS\n<1>2. c = c\n<1> QED",
    ],
  ])("rejects %s", async (_title, source) => {
    await expect(checkNames(source)).rejects.toThrow(TlaSyntaxError);
  });

  it("accepts USE and HIDE of theorems, assumptions, steps, and definitions", async () => {
    const result = await checkNames(
      "EXTENDS Naturals\nfoo == 1\nUSE foo, foo > 0 DEF foo\nASSUME A == foo \\in Nat\nHIDE A\nTHEOREM T == foo = 1\nHIDE T DEF foo\nTHEOREM U == ASSUME NEW n \\in Nat PROVE n >= 0\n<1>1. n >= 0\n  OBVIOUS\n<1>2. HIDE <1>1, T\n<1> QED\n  BY <1>1",
    );
    expect(result.status).toBe("success");
  });

  it("resolves NEW, SUFFICES, PICK, DEFINE, and theorem labels in the steps they scope", async () => {
    const result = await checkNames(
      [
        "EXTENDS Naturals",
        "THEOREM Thm == ASSUME NEW S PROVE lab :: S = S",
        "<1> SUFFICES ASSUME NEW n \\in Nat PROVE n + 0 = n OBVIOUS",
        "<1>1. PICK m \\in Nat : m = n OBVIOUS",
        "<1> DEFINE k == m + n",
        "<1>2. ASSUME NEW c PROVE Thm!lab /\\ k = c",
        "  <2>1. c = c OBVIOUS",
        "  <2> QED",
        "<1> QED BY <1>2",
      ].join("\n"),
    );
    expect(result.status).toBe("success");
  });

  it("reads instance-qualified subscripts", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\n---- MODULE Inner ----\nVARIABLE x\nvars == <<x>>\nNext == x' = (x + 1) % 3\n====\nI == INSTANCE Inner\nSpec == x = 0 /\\ [][I!Next]_I!vars /\\ WF_I!vars(I!Next)\nProp == <>(x = 2)\nTHEOREM Spec => WF_I!vars(I!Next)\n====",
      config: "SPECIFICATION Spec\nPROPERTY Prop",
    });
    expect([result.status, result.generatedStates, result.distinctStates]).toEqual([
      "success",
      4,
      3,
    ]);
  });

  it.each([
    ["WF_Id(x)(Next)", "success"],
    ["SF_I(1)!B(x)(Next)", "success"],
    ["WF_Id(1)(Next)", "liveness-violation"],
  ])(
    "applies the fairness subscript in %s to its arguments, like TLC",
    async (fairness, status) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\n---- MODULE Inner ----\nB(p) == <<p>>\n====\nI(q) == INSTANCE Inner\nId(v) == v\nNext == x' = (x + 1) % 3\nSpec == x = 0 /\\ [][Next]_x /\\ ${fairness}\nProp == <>(x = 2)\n====\n`,
        config: "SPECIFICATION Spec\nPROPERTY Prop",
      });
      expect([result.status, result.generatedStates, result.distinctStates]).toEqual([
        status,
        4,
        3,
      ]);
    },
  );

  it.each([
    ["an unknown argument", "C == WF_Op(Nope)(y' = 1)", 5, 12, 15, "Unknown operator: `Nope'."],
    [
      "too many arguments",
      "C == WF_Op(1, 2)(y' = 1)",
      5,
      11,
      16,
      "The operator Op requires 1 arguments.",
    ],
    [
      "an action-level argument",
      "C == SF_Op(y')(y' = 1)",
      5,
      6,
      22,
      "Level error in applying operator $SF:\nThe level of argument 1 exceeds the maximum level allowed by the operator.",
    ],
    [
      "arguments to a variable",
      "C == WF_y(y)(y' = 1)",
      5,
      10,
      12,
      "The operator y requires 0 arguments.",
    ],
    [
      "too many arguments to an instance's operator",
      "---- MODULE Inner ----\nEXTENDS Naturals\nVARIABLE z\nB(q) == z + q\n====\nI(p) == INSTANCE Inner WITH z <- y\nC == WF_I(1)!B(1, 2)(y' = 1)",
      11,
      15,
      20,
      "The operator I!B requires 1 arguments.",
    ],
    [
      "an action-level argument to an instance's operator",
      "---- MODULE Inner ----\nEXTENDS Naturals\nVARIABLE z\nB(q) == z + q\n====\nI(p) == INSTANCE Inner WITH z <- y\nC == WF_I(1)!B(y')(y' = 1)",
      11,
      6,
      26,
      "Level error in applying operator $WF:\nThe level of argument 1 exceeds the maximum level allowed by the operator.",
    ],
  ])(
    "reports %s in a fairness subscript applied before a parenthesized action, like SANY",
    async (_title, definition, line, start, end, message) => {
      await expect(
        checkNames(`EXTENDS Naturals\nVARIABLE y\nOp(a) == a\n${definition}`),
      ).rejects.toMatchObject({
        sany: {
          errors: [
            {
              location: `line ${line}, col ${start} to line ${line}, col ${end} of module M`,
              message,
            },
          ],
          warnings: [],
        },
      });
    },
  );

  it.each([
    ["a conjunction", "THEOREM T == TRUE\nPROOF BY T /\\ TRUE"],
    ["an argument", "F(a) == a\nTHEOREM T == TRUE\nPROOF BY F(T)"],
    ["a step", "F(a) == a\nTHEOREM T == TRUE\n<1>1. F(T)\n  OBVIOUS\n<1> QED BY <1>1"],
    ["a DEFINE step", "F(a) == a\nTHEOREM T == TRUE\n<1> DEFINE G == F(T)\n<1> QED BY G"],
    ["a USE step", "F(a) == a\nTHEOREM T == TRUE\n<1> USE F(T)\n<1> QED"],
    [
      "an instance a DEFINE step names",
      "---- MODULE Inner ----\nOp(a) == TRUE\n====\nTHEOREM T == TRUE\n<1> DEFINE h == INSTANCE Inner\n<1> QED BY h!Op(T)",
    ],
  ])("reads a theorem's name in %s of its own proof, like SANY", async (_title, source) => {
    expect((await checkNames(source)).status).toBe("success");
  });

  it.each([
    ["T!a!2", "THEOREM T == ASSUME a :: ASSUME 1 = 1 PROVE 2 = 2 PROVE TRUE\nX == T!a!2"],
    ["T!a!1", "THEOREM T == ASSUME a :: ASSUME TRUE PROVE TRUE PROVE TRUE\nX == T!a!1"],
    ["T!a!b", "THEOREM T == ASSUME a :: ASSUME TRUE PROVE b :: TRUE PROVE TRUE\nX == T!a!b"],
    [
      "T!a as a fact",
      "THEOREM T == ASSUME a :: ASSUME TRUE PROVE TRUE PROVE TRUE\nTHEOREM U == TRUE\nPROOF BY T!a",
    ],
    [
      "T!a as a fact, inside an unlabeled ASSUME/PROVE",
      "THEOREM T == ASSUME ASSUME a :: ASSUME TRUE PROVE TRUE PROVE TRUE PROVE TRUE\nTHEOREM U == TRUE\nPROOF BY T!a",
    ],
  ])("selects %s of a labeled nested ASSUME/PROVE, like SANY", async (_title, source) => {
    expect((await checkNames(source)).status).toBe("success");
  });

  const labeled = "a :: ASSUME TRUE PROVE TRUE";
  it.each([
    [
      `THEOREM T == ASSUME a :: TRUE, ${labeled} PROVE TRUE`,
      [["line 2, col 32 to line 2, col 58", "Duplicate label `a'."]],
    ],
    [
      `THEOREM T == ASSUME ${labeled} PROVE a :: TRUE`,
      [["line 2, col 55 to line 2, col 63", "Duplicate label `a'."]],
    ],
    [
      `THEOREM T == ASSUME ${labeled} PROVE TRUE\nX == T!1`,
      [["line 3, col 6 to line 3, col 8", "ASSUME/PROVE used where an expression is required."]],
    ],
    [
      "THEOREM T == ASSUME a :: ASSUME b :: ASSUME TRUE PROVE TRUE PROVE TRUE PROVE TRUE\nX == T!a!b",
      [["line 3, col 6 to line 3, col 10", "ASSUME/PROVE used where an expression is required."]],
    ],
    [
      `THEOREM T == TRUE\n<1>1. ASSUME ${labeled} PROVE TRUE\n  OBVIOUS\n<1>2. <1>1!a\n  OBVIOUS\n<1> QED`,
      [["line 5, col 7 to line 5, col 12", "ASSUME/PROVE used where an expression is required."]],
    ],
    [
      "THEOREM T == ASSUME a :: ASSUME TRUE PROVE b :: TRUE PROVE TRUE\nX == T!b",
      [["line 3, col 8 to line 3, col 8", "Cannot find label `b'."]],
    ],
    [
      `THEOREM T == ASSUME ${labeled} PROVE TRUE\nX == T!a!3`,
      [
        [
          "line 3, col 10 to line 3, col 10",
          "Nonexistent operand specified by `argument selector 3'.",
        ],
      ],
    ],
    [
      `THEOREM T == ASSUME ${labeled} PROVE TRUE\nX == T!a!:`,
      [
        [
          "line 3, col 10 to line 3, col 10",
          "`!:' can be used only after a name and either at the end after an\noperator name or before an operator name.",
        ],
      ],
    ],
    [
      "THEOREM T == ASSUME a :: ASSUME NEW y, b :: ASSUME TRUE PROVE TRUE PROVE TRUE PROVE TRUE",
      [
        [
          "line 2, col 40 to line 2, col 66",
          "Label not allowed within scope of declaration in nested ASSUME/PROVE.",
        ],
      ],
    ],
    [
      "THEOREM T == ASSUME NEW x, a :: ASSUME x = 1 PROVE TRUE PROVE TRUE\nTHEOREM U == TRUE\nPROOF BY T!a",
      [
        [
          "line 4, col 12 to line 4, col 12",
          "Accessing subexpression labeled `a' of ASSUME/PROVE clause within the scope of a declaration\n from outside that declaration's scope.",
        ],
      ],
    ],
    [
      `THEOREM T == ASSUME ${labeled} PROVE TRUE\nUSE DEF T!a`,
      [
        ["line 3, col 9 to line 3, col 11", "DEF clause entry should describe a defined operator."],
        ["line 3, col 1 to line 3, col 11", "Empty USE or HIDE statement."],
      ],
    ],
    [
      "THEOREM T == ASSUME ASSUME TRUE PROVE TRUE PROVE TRUE\nUSE DEF T!1",
      [
        ["line 3, col 9 to line 3, col 11", "Selected ASSUME/PROVE instead of expression."],
        ["line 3, col 9 to line 3, col 11", "DEF clause entry should describe a defined operator."],
        ["line 3, col 1 to line 3, col 11", "Empty USE or HIDE statement."],
      ],
    ],
    ...[
      [`THEOREM T == ASSUME ${labeled} PROVE TRUE\nHIDE T!a`, "line 3, col 6 to line 3, col 8"],
      [
        `THEOREM T == TRUE\n<1>1. ASSUME ${labeled} PROVE TRUE\n  OBVIOUS\n<1> HIDE <1>1!a\n<1> QED`,
        "line 5, col 10 to line 5, col 15",
      ],
    ].map((entry): [string, [string, string][]] => [
      entry[0],
      [
        [
          entry[1],
          "The only expression allowed as a fact in a HIDE is \nthe name of a theorem, assumption, or step.",
        ],
      ],
    ]),
  ])("checks the labeled nested ASSUME/PROVE in %j like SANY", async (source, errors) => {
    await expect(
      check({ source: `---- MODULE M ----\n${source}\n====`, config: "" }),
    ).rejects.toMatchObject({
      sany: {
        errors: errors.map((error) => ({
          location: `${error[0]} of module M`,
          message: error[1],
        })),
      },
    });
  });

  it.each(["2147483647", "4294967296"])(
    "reports the nonexistent operand of the argument selector %s, where SANY's Integer.parseInt throws past 2147483647",
    async (number) => {
      await expect(
        check({ source: `---- MODULE M ----\nOp == {1, 2}\nX == Op!${number}\n====`, config: "" }),
      ).rejects.toMatchObject({
        sany: {
          errors: [
            {
              location: `line 3, col 9 to line 3, col ${8 + number.length} of module M`,
              message: `Nonexistent operand specified by \`argument selector ${number}'.`,
            },
          ],
        },
      });
    },
  );

  const theorem = (steps: string[]) => `THEOREM T == TRUE\n${steps.join("\n")}\n<1> QED`;

  it.each([
    [
      "a chain of infix steps",
      theorem([
        "<1>1. 1 = 1 OBVIOUS",
        "<1>2. @ = 1 OBVIOUS",
        "<1>3. @ /\\ TRUE OBVIOUS",
        "<1>4. @ \\/ TRUE OBVIOUS",
      ]),
    ],
    [
      "a step after a SUFFICES step",
      theorem([
        "<1>1. TRUE /\\ TRUE OBVIOUS",
        "<1> SUFFICES 2 = 2 OBVIOUS",
        "<1>2. @ \\in {TRUE} OBVIOUS",
      ]),
    ],
    [
      "a step after a HAVE step (VoteProof)",
      "LEMMA L == TRUE => (1 = 1)\n<1> HAVE TRUE\n<1>2. 1 = 1\n  BY DEF L\n<1>3. @ = L!2!2\n  BY DEF L\n<1>4. QED\n  BY <1>2, <1>3",
    ],
    [
      "a step after a step with a proof",
      theorem(["<1>1. 1 = 1", "  <2>1. 2 = 2 OBVIOUS", "  <2> QED", "<1>2. @ = 1 OBVIOUS"]),
    ],
  ])(
    "reads an @ that starts %s as the previous step's right side, like SANY",
    async (_title, source) => {
      expect((await checkNames(source)).status).toBe("success");
    },
  );

  const undefinedAt = (line: number, column: number) => ({
    location: `line ${line}, col ${column} to line ${line}, col ${column} of module M`,
    message: "@ used where its meaning is not defined.",
  });

  it.each([
    [
      "after a HAVE step",
      theorem(["<1>1. 1 = 1 OBVIOUS", "<1> HAVE TRUE", "<1>2. @ = 1 OBVIOUS"]),
      [undefinedAt(5, 7)],
    ],
    [
      "at the start of a proof, or on the right",
      theorem(["<1>1. 1 = 1", "  <2>1. @ = 1 OBVIOUS", "  <2> QED", "<1>2. @ = @ OBVIOUS"]),
      [undefinedAt(4, 9), undefinedAt(6, 11)],
    ],
    [
      "in parentheses",
      theorem(["<1>1. 1 = 1 OBVIOUS", "<1>2. (@) = 1 OBVIOUS"]),
      [undefinedAt(4, 8)],
    ],
    [
      "after an ASSUME/PROVE step",
      theorem(["<1>1. ASSUME TRUE PROVE 1 = 1 OBVIOUS", "<1>2. @ = 1 OBVIOUS"]),
      [undefinedAt(4, 7)],
    ],
    [
      "after a bulleted list",
      theorem(["<1>1. /\\ 1 = 1\n      /\\ TRUE OBVIOUS", "<1>2. @ = 1 OBVIOUS"]),
      [undefinedAt(5, 7)],
    ],
    [
      "in the first of two conjunctions",
      theorem(["<1>1. 1 = 1 OBVIOUS", "<1>2. @ /\\ TRUE /\\ TRUE OBVIOUS"]),
      [undefinedAt(4, 7)],
    ],
    [
      "in a SUFFICES step",
      theorem(["<1>1. 1 = 1 OBVIOUS", "<1>2. SUFFICES @ = 1 OBVIOUS"]),
      [undefinedAt(4, 16)],
    ],
    [
      "before an unknown operator",
      theorem(["<1>1. 1 = 1 OBVIOUS", "<1>2. @ = Nope OBVIOUS"]),
      [
        {
          location: "line 4, col 11 to line 4, col 14 of module M",
          message: "Unknown operator: `Nope'.",
        },
      ],
    ],
  ])("reports a step's @ %s like SANY", async (_title, source, errors) => {
    await expect(checkNames(source)).rejects.toMatchObject({ sany: { errors, warnings: [] } });
  });

  it.each([
    ["a bound variable before a definition of that name", "F == \\E B \\in {1} : TRUE\nB == 1"],
    [
      "sibling quantifiers with one name",
      "F == (\\E y \\in {1} : TRUE) /\\ (\\E y \\in {2} : TRUE)",
    ],
    [
      "a LET definition whose body binds its own name",
      "F == LET e == CHOOSE e \\in {1} : TRUE IN e",
    ],
    ["a LET definition named after the definition it is in", "F == LET F == 2 IN F"],
    [
      "a definition named after a recursive LET definition before it",
      "G == LET RECURSIVE F(_)\n         F(n) == n\n     IN F(1)\nF == LET F == 2 IN F",
    ],
    [
      "a LET parameter named after a later LET definition",
      "F == LET A(B) == B\n         B == 1\n     IN A(B)",
    ],
    [
      "a recursive LET definition",
      "F == LET RECURSIVE G(_)\n         G(n) == IF n = 0 THEN 0 ELSE G(0)\n     IN G(1)",
    ],
    [
      "operator arguments of the arity a parameter takes",
      "D(Op(_)) == Op(42)\nG(a) == a\nF == D(G) = D(LAMBDA a : a)",
    ],
    [
      "operator arguments in named assumptions",
      "D(Op(_)) == Op(42)\nFoo == 1 = 1\nASSUME A == D(LAMBDA a : a) = 42\nAXIOM B == <<D(LAMBDA a : a)>> # <<>>\nASSUME C == \\A v \\in {1} : D(LAMBDA a : a) = 42 /\\ Foo!1 = 1",
    ],
    [
      "an operator argument in a bound set several names share",
      "EXTENDS Naturals\nAp1(F(_)) == F(1)\nASSUME (\\A a, b \\in Ap1(LAMBDA p : {p, 2}) : a = b) = FALSE /\\ {<<a, b>> : a, b \\in Ap1(LAMBDA p : {p})} = {<<1, 1>>} /\\ [a, b \\in Ap1(LAMBDA p : {p}) |-> a + b][1, 1] = 2",
    ],
    [
      "an operator argument to an operator of a standard module a LET instantiates",
      "ASSUME LET S == INSTANCE Sequences IN S!SelectSeq(<<1, 2>>, LAMBDA a : a = 2) = <<2>>",
    ],
    [
      "an inner module that only a LET instantiates, which SANY rejects",
      "---- MODULE Inner ----\nK == 1\n====\nF == LET N == INSTANCE Inner IN N!K",
    ],
    [
      "an inner module with an inner module of its own that only a LET instantiates, which SANY fails to parse",
      "---- MODULE Inner ----\n---- MODULE Nested ----\nJ == 1\n====\nK == 1\n====\nF == LET N == INSTANCE Inner IN N!K",
    ],
    [
      "a definition after a field named THEOREM, AXIOM or DOMAIN, which SANY rejects",
      "r == [a |-> 1]\nF == r.THEOREM\nG == [r EXCEPT !.AXIOM = 1]\nH == r.DOMAIN\nI == 1",
    ],
    [
      "an operator substituted before a LEMMA, which SANY rejects",
      "EXTENDS Integers\n---- MODULE Inner ----\nCONSTANT G(_, _)\n====\nI == INSTANCE Inner WITH G <- -\nLEMMA TRUE",
    ],
    [
      "a selection into an ASSUME/PROVE theorem through a named instance",
      "---- MODULE Base ----\nTHEOREM Foo == ASSUME TRUE PROVE TRUE\n====\nI == INSTANCE Base\nX == I!Foo!1",
    ],
    [
      "a selection through an instance into a label that an ASSUME/PROVE theorem selects",
      "---- MODULE Base ----\nTHEOREM Thm == ASSUME TRUE PROVE l2 :: 1 = 2\nTHEOREM T3 == ASSUME TRUE PROVE Thm!l2\n====\nI == INSTANCE Base\nX == I!T3!2!1!1\nINSTANCE Base\nY == T3!2!1!2",
    ],
    [
      "an ASSUME/PROVE theorem a named instance substitutes into, used as an expression",
      "---- MODULE Base ----\nCONSTANT c\nTHEOREM Foo == ASSUME NEW y PROVE y = c\n====\nI == INSTANCE Base WITH c <- 1\nX == I!Foo\nLEMMA I!Foo",
    ],
    [
      "an ASSUME/PROVE theorem an instance with a parameter substitutes into, used as an expression or operator",
      "---- MODULE Base ----\nCONSTANT c\nTHEOREM Foo == ASSUME NEW y PROVE y = c\n====\nJ(p) == INSTANCE Base WITH c <- p\nY == J(1)!Foo\nOp(G(_)) == 1\nZ == Op(J!Foo)",
    ],
    [
      "an ASSUME/PROVE theorem an unnamed instance substitutes into, used as an expression",
      "---- MODULE Base ----\nCONSTANT c\nTHEOREM Foo == ASSUME NEW y PROVE y = c\n====\nINSTANCE Base WITH c <- 1\nX == Foo",
    ],
    [
      "a definition named like a theorem that an instance with substitutions reuses from a module without parameters, which SANY never imports",
      "---- MODULE P ----\nTHEOREM Foo == TRUE\n====\n---- MODULE Base ----\nEXTENDS P\nCONSTANT c\n====\nFoo == 1\nINSTANCE Base WITH c <- 1",
    ],
  ])("accepts %s", async (_title, source) => {
    expect((await checkNames(source)).status).toBe("success");
  });

  it("defines prefix, postfix, and <: operators", async () => {
    const result = await checkNames(
      "EXTENDS Naturals\nn ^+ == n + 1\n-. n == 10 - n\na <: b == a - b\nASSUME (2^+) = 3 /\\ -4 = 6 /\\ (5 <: 2) = 3",
    );
    expect(result.status).toBe("success");
  });

  it("applies operators in prefix form and reads keywords as field names", async () => {
    const result = await checkNames(
      'EXTENDS Naturals\nn ^+ == n + 1\nASSUME +(4, 6) = 10 /\\ ^+(2) = 3\nASSUME [[x \\in {"THEN"} |-> 1] EXCEPT !.THEN = 2].THEN = 2',
    );
    expect(result.status).toBe("success");
  });

  it("takes infix operators as parameters", async () => {
    const result = await checkNames(
      "EXTENDS Naturals\nFoo(a, _--_) == a -- 1\nASSUME Foo(7, +) = 8 /\\ Foo(7, *) = 7",
    );
    expect(result.status).toBe("success");
  });

  it("accepts recursive functions, named assumptions, and operator aliases", async () => {
    const result = await checkNames(
      "EXTENDS Naturals\nRECURSIVE fact\ntwice[n \\in Nat] == fact[n] * 2\nfact[n \\in Nat] == IF n = 0 THEN 1 ELSE n * fact[n - 1]\nASSUME Positive == twice[3] = 12\nASSUME Positive\na \\oplus b == a + b\nASSUME 1 (+) 2 = 3",
    );
    expect(result.status).toBe("success");
  });

  it("keeps a recursive function lazy, so it computes only the arguments a spec applies it to", async () => {
    const result = await checkNames(
      "EXTENDS Naturals\nsteps[n \\in 0..20] == IF n = 1 THEN 0 ELSE IF n % 2 = 0 THEN 1 + steps[n \\div 2] ELSE 1 + steps[3 * n + 1]\nASSUME steps[5] = 5",
    );
    expect(result.status).toBe("success");
  });

  it("reports an operator named as its own parameter in a module without declarations like SANY", async () => {
    await expect(
      check({ source: "---- MODULE M ----\nA(A) == A\n====", config: "" }),
    ).rejects.toThrow(
      createSanyError([
        {
          location: "line 2, col 1 to line 2, col 9 of module M",
          message: "Operator A already defined or declared.",
        },
      ]),
    );
  });

  it("rejects RandomSubsetSet, which TLC's Randomization module does not define", async () => {
    await expect(
      checkNames('EXTENDS Randomization\nASSUME RandomSubsetSet(2, "0.5", {1, 2}) = {}'),
    ).rejects.toThrow(TlaSyntaxError);
  });

  const exceptSelection = "Selecting subexpression of an EXCEPT not yet implemented.";
  const letSelector = "A name selector here must be from a LET clause.";
  const noOperands = "Choosing operand `argument selector 1' of subexpression with no operands.";
  it.each([
    ["f == g", [["line 2, col 6 to line 2, col 6", "Unknown operator: `g'."]]],
    [
      "f == [i \\in {1} |-> i]\ng == <<@>> /\\ [f EXCEPT ![@] = LET h == @ IN [@ EXCEPT ![1] = @]]",
      [
        ["line 3, col 8 to line 3, col 8", "@ used where its meaning is not defined."],
        ["line 3, col 27 to line 3, col 27", "@ used where its meaning is not defined."],
      ],
    ],
    [
      "op == WF_@(TRUE)",
      [["line 2, col 10 to line 2, col 10", "@ used where its meaning is not defined."]],
    ],
    [
      "f == <<1>>\nop == [f EXCEPT ![1] = WF_@(TRUE)]",
      [
        [
          "line 3, col 7 to line 3, col 34",
          "Level error in applying operator $Except:\nThe level of argument 2 exceeds the maximum level allowed by the operator.",
        ],
      ],
    ],
    [
      "f[a \\in f] == 1\nG == LET h[b \\in h] == 1 IN h\nRECURSIVE k\nk[c \\in k] == 1",
      [
        ["line 2, col 9 to line 2, col 9", "Unknown operator: `f'."],
        ["line 3, col 18 to line 3, col 18", "Unknown operator: `h'."],
      ],
    ],
    [
      "RECURSIVE Map(_), f(_, _)\nMap(a, b) == 1\nf(a) == a",
      [
        [
          "line 3, col 1 to line 3, col 14",
          "Definition of Map has different arity than its RECURSIVE declaration.",
        ],
        [
          "line 4, col 1 to line 4, col 9",
          "Definition of f has different arity than its RECURSIVE declaration.",
        ],
      ],
    ],
    [
      "G == LET RECURSIVE F(_), h(_), K\n         F == 1\n         h[a \\in {1}] == 1\n     IN <<F, h>>",
      [
        [
          "line 3, col 10 to line 3, col 15",
          "Definition of F has different arity than its RECURSIVE declaration.",
        ],
        [
          "line 4, col 10 to line 4, col 26",
          "Function h has operator arguments in its RECURSIVE declaration.",
        ],
        [
          "line 2, col 26 to line 2, col 29",
          "Symbol h declared in RECURSIVE statement but not defined.",
        ],
        [
          "line 2, col 32 to line 2, col 32",
          "Symbol K declared in RECURSIVE statement but not defined.",
        ],
        ["line 5, col 11 to line 5, col 11", "The operator F requires 1 arguments."],
        ["line 5, col 14 to line 5, col 14", "The operator h requires 1 arguments."],
      ],
    ],
    [
      "EXTENDS Naturals\nRECURSIVE A, B(_), F\nG == F\nA(p) == A\nB == B(1)\nC == A + B(2)\nD == LET RECURSIVE E\n         E(q) == E\n     IN E + E(1)\nF(r) == 1",
      [
        [
          "line 5, col 1 to line 5, col 9",
          "Definition of A has different arity than its RECURSIVE declaration.",
        ],
        [
          "line 5, col 9 to line 5, col 9",
          "Wrong number of arguments (0) given to operator 'A', \nwhich requires 1 arguments.",
        ],
        [
          "line 6, col 1 to line 6, col 9",
          "Definition of B has different arity than its RECURSIVE declaration.",
        ],
        [
          "line 6, col 6 to line 6, col 9",
          "Wrong number of arguments (1) given to operator 'B', \nwhich requires 0 arguments.",
        ],
        [
          "line 7, col 6 to line 7, col 6",
          "Wrong number of arguments (0) given to operator 'A', \nwhich requires 1 arguments.",
        ],
        [
          "line 7, col 10 to line 7, col 13",
          "Wrong number of arguments (1) given to operator 'B', \nwhich requires 0 arguments.",
        ],
        [
          "line 9, col 10 to line 9, col 18",
          "Definition of E has different arity than its RECURSIVE declaration.",
        ],
        [
          "line 9, col 18 to line 9, col 18",
          "Wrong number of arguments (0) given to operator 'E', \nwhich requires 1 arguments.",
        ],
        [
          "line 10, col 9 to line 10, col 9",
          "Wrong number of arguments (0) given to operator 'E', \nwhich requires 1 arguments.",
        ],
        ["line 10, col 14 to line 10, col 16", "The operator E requires 0 arguments."],
        [
          "line 11, col 1 to line 11, col 9",
          "Definition of F has different arity than its RECURSIVE declaration.",
        ],
      ],
    ],
    [
      "EXTENDS Naturals\nRECURSIVE F(_), G\nA == F(1)!1 + G!1\nF(n) == IF n = 0 THEN 0 ELSE F(n - 1)!1\nG == LET RECURSIVE H(_)\n         H(k) == H(k)!1\n     IN G!1\nB == F(2)!1 + G!1",
      [
        [
          "line 4, col 6 to line 4, col 6",
          "Subexpression of  `F' used inside the operator's definition.",
        ],
        [
          "line 4, col 15 to line 4, col 15",
          "Subexpression of  `G' used inside the operator's definition.",
        ],
        [
          "line 5, col 30 to line 5, col 30",
          "Subexpression of  `F' used inside the operator's definition.",
        ],
        [
          "line 7, col 18 to line 7, col 18",
          "Subexpression of  `H' used inside the operator's definition.",
        ],
        [
          "line 8, col 9 to line 8, col 9",
          "Subexpression of  `G' used inside the operator's definition.",
        ],
      ],
    ],
    [
      "CONSTANT C(_)\nVARIABLE v\n---- MODULE In ----\nCONSTANT k, F(_)\n====\nOp(P(_)) == P(1)\nA == WF_v(LAMBDA p : lab:: p)\nD == Op(LAMBDA r : r) /\\ Op(LAMBDA r, s : r)\nI == INSTANCE In WITH k <- LAMBDA a : a, F <- LAMBDA a : a\nG(a) == a\nH == G(LAMBDA z : z) /\\ C(LAMBDA z : z)",
      [
        [
          "line 8, col 11 to line 8, col 28",
          "LAMBDA expression used where an expression is required.",
        ],
        [
          "line 9, col 26 to line 9, col 27",
          "Lambda expression with arity 2 used as argument 1 of operator `Op', \nbut an operator of arity 1 is required.",
        ],
        [
          "line 9, col 26 to line 9, col 44",
          "Argument number 1 to operator 'Op' \nshould be a 1-parameter operator.",
        ],
        [
          "line 10, col 28 to line 10, col 39",
          "LAMBDA expression used where an expression is required.",
        ],
        [
          "line 12, col 8 to line 12, col 19",
          "LAMBDA expression used where an expression is required.",
        ],
        [
          "line 12, col 27 to line 12, col 38",
          "LAMBDA expression used where an expression is required.",
        ],
      ],
    ],
    [
      "f == 1 + 1",
      [
        [
          "line 2, col 8 to line 2, col 8",
          "Could not find declaration or definition of symbol '+'.",
        ],
        ["line 2, col 6 to line 2, col 10", "Couldn't resolve infix operator symbol `+'."],
      ],
    ],
    [
      "f == -1",
      [
        [
          "line 2, col 6 to line 2, col 6",
          "Could not find declaration or definition of symbol '-.'.",
        ],
        ["line 2, col 6 to line 2, col 7", "Couldn't resolve prefix operator symbol `-.'."],
      ],
    ],
    [
      "f == 1 (+) 2 /\\ 1 \\circ 2 /\\ 1 (\\X) 2",
      [
        [
          "line 2, col 8 to line 2, col 10",
          "Could not find declaration or definition of symbol '(+)'.",
        ],
        ["line 2, col 6 to line 2, col 12", "Couldn't resolve infix operator symbol `(+)'."],
        [
          "line 2, col 19 to line 2, col 23",
          "Could not find declaration or definition of symbol '\\circ'.",
        ],
        ["line 2, col 17 to line 2, col 25", "Couldn't resolve infix operator symbol `\\circ'."],
        [
          "line 2, col 32 to line 2, col 35",
          "Could not find declaration or definition of symbol '(\\X)'.",
        ],
        ["line 2, col 30 to line 2, col 37", "Couldn't resolve infix operator symbol `(\\X)'."],
      ],
    ],
    [
      "g == 1^+",
      [
        [
          "line 2, col 7 to line 2, col 8",
          "Could not find declaration or definition of symbol '^+'.",
        ],
        ["line 2, col 6 to line 2, col 8", "Couldn't resolve postfix operator symbol `^+'."],
      ],
    ],
    ["Ab == 1\nf == Abc", [["line 3, col 6 to line 3, col 8", "Unknown operator: `Abc'."]]],
    [
      "f == y!1 /\\ c!1 /\\ T!1 /\\ A!1 /\\ g(1) /\\ U!1 /\\ h!1\nVARIABLE y\nCONSTANT c\nTHEOREM T == 1 = 1\nASSUME A == 1 = 1\nRECURSIVE g(_)\ng(n) == n\nTHEOREM U == ASSUME 1 = 1 PROVE 2 = 2\nh == {1}",
      [
        ["line 2, col 6 to line 2, col 6", "Unknown operator: `y'."],
        ["line 2, col 13 to line 2, col 13", "Unknown operator: `c'."],
        ["line 2, col 20 to line 2, col 20", "Unknown operator: `T'."],
        ["line 2, col 27 to line 2, col 27", "Unknown operator: `A'."],
        ["line 2, col 34 to line 2, col 34", "Unknown operator: `g'."],
        ["line 2, col 42 to line 2, col 42", "Unknown operator: `U'."],
        ["line 2, col 49 to line 2, col 49", "Unknown operator: `h'."],
      ],
    ],
    [
      "RECURSIVE g(_)\nf == g!1\ng(n) == {n}\n---- MODULE Inner ----\nCONSTANT k\n====\nI == INSTANCE Inner WITH k <- d\nCONSTANT d\nTHEOREM T == ASSUME 1 = 1 PROVE 2 = 2\nPROOF BY T!1",
      [
        ["line 3, col 6 to line 3, col 8", "The operator g requires 1 arguments."],
        ["line 8, col 31 to line 8, col 31", "Unknown operator: `d'."],
      ],
    ],
    [
      "EXTENDS Naturals\nf == -1",
      [
        [
          "line 3, col 6 to line 3, col 6",
          "Could not find declaration or definition of symbol '-.'.",
        ],
        ["line 3, col 6 to line 3, col 7", "Couldn't resolve prefix operator symbol `-.'."],
      ],
    ],
    [
      "EXTENDS Naturals\ng == 1^+",
      [
        [
          "line 3, col 7 to line 3, col 8",
          "Could not find declaration or definition of symbol '^+'.",
        ],
        ["line 3, col 6 to line 3, col 8", "Couldn't resolve postfix operator symbol `^+'."],
      ],
    ],
    [
      "Foo(a) == a\ng == Foo(1,  2)",
      [["line 3, col 9 to line 3, col 15", "The operator Foo requires 1 arguments."]],
    ],
    [
      "THEOREM T == TRUE\nHIDE T, TRUE, {}",
      ["line 3, col 9 to line 3, col 12", "line 3, col 15 to line 3, col 16"].map((location) => [
        location,
        "The only expression allowed as a fact in a HIDE is \nthe name of a theorem, assumption, or step.",
      ]),
    ],
    [
      "Foo(a) == a\ng == Foo",
      [["line 3, col 6 to line 3, col 8", "The operator Foo requires 1 arguments."]],
    ],
    [
      "f == A /\\ B /\\ C(1)\ng == D",
      [
        ["line 2, col 6 to line 2, col 6", "Unknown operator: `A'."],
        ["line 2, col 11 to line 2, col 11", "Unknown operator: `B'."],
        ["line 2, col 16 to line 2, col 16", "Unknown operator: `C'."],
        ["line 3, col 6 to line 3, col 6", "Unknown operator: `D'."],
      ],
    ],
    [
      "Op(a, b) == a\nf == Op(F) /\\ Op(G, H, I) /\\ Op /\\ J",
      [
        ["line 3, col 8 to line 3, col 10", "The operator Op requires 2 arguments."],
        ["line 3, col 17 to line 3, col 25", "The operator Op requires 2 arguments."],
        ["line 3, col 30 to line 3, col 31", "The operator Op requires 2 arguments."],
        ["line 3, col 36 to line 3, col 36", "Unknown operator: `J'."],
      ],
    ],
    [
      "f == (A + B) /\\ C\ng == -D /\\ E",
      [
        [
          "line 2, col 9 to line 2, col 9",
          "Could not find declaration or definition of symbol '+'.",
        ],
        ["line 2, col 7 to line 2, col 11", "Couldn't resolve infix operator symbol `+'."],
        ["line 2, col 17 to line 2, col 17", "Unknown operator: `C'."],
        [
          "line 3, col 6 to line 3, col 6",
          "Could not find declaration or definition of symbol '-.'.",
        ],
        ["line 3, col 6 to line 3, col 7", "Couldn't resolve prefix operator symbol `-.'."],
        ["line 3, col 12 to line 3, col 12", "Unknown operator: `E'."],
      ],
    ],
    [
      "f == [a |-> Q, a |-> R, b |-> S, b |-> T] /\\ [c : U, c : V]",
      [
        ["line 2, col 13 to line 2, col 13", "Unknown operator: `Q'."],
        ["line 2, col 16 to line 2, col 16", "Non-unique fields in constructor."],
        ["line 2, col 22 to line 2, col 22", "Unknown operator: `R'."],
        ["line 2, col 31 to line 2, col 31", "Unknown operator: `S'."],
        ["line 2, col 34 to line 2, col 34", "Non-unique fields in constructor."],
        ["line 2, col 40 to line 2, col 40", "Unknown operator: `T'."],
        ["line 2, col 51 to line 2, col 51", "Unknown operator: `U'."],
        ["line 2, col 54 to line 2, col 54", "Non-unique fields in constructor."],
        ["line 2, col 58 to line 2, col 58", "Unknown operator: `V'."],
      ],
    ],
    [
      "F(a) == a\nG(a) == a\nf == F(G) /\\ LET L(y) == y IN F(L) /\\ A",
      [
        ["line 4, col 8 to line 4, col 8", "The operator G requires 1 arguments."],
        ["line 4, col 33 to line 4, col 33", "The operator L requires 1 arguments."],
        ["line 4, col 39 to line 4, col 39", "Unknown operator: `A'."],
      ],
    ],
    [
      "f == LET L == K IN L /\\ M\ng == \\A y \\in N : \\E z \\in O : P(y, z)",
      [
        ["line 2, col 15 to line 2, col 15", "Unknown operator: `K'."],
        ["line 2, col 25 to line 2, col 25", "Unknown operator: `M'."],
        ["line 3, col 15 to line 3, col 15", "Unknown operator: `N'."],
        ["line 3, col 28 to line 3, col 28", "Unknown operator: `O'."],
        ["line 3, col 32 to line 3, col 32", "Unknown operator: `P'."],
      ],
    ],
    [
      "THEOREM ASSUME NEW a \\in A, B PROVE C(a)\n<1>1. D\n<1> DEFINE G == H\n<1>2. QED\nASSUME S",
      [
        ["line 2, col 26 to line 2, col 26", "Unknown operator: `A'."],
        ["line 2, col 29 to line 2, col 29", "Unknown operator: `B'."],
        ["line 2, col 37 to line 2, col 37", "Unknown operator: `C'."],
        ["line 3, col 7 to line 3, col 7", "Unknown operator: `D'."],
        ["line 4, col 17 to line 4, col 17", "Unknown operator: `H'."],
        ["line 6, col 8 to line 6, col 8", "Unknown operator: `S'."],
      ],
    ],
    [
      "---- MODULE Inner ----\nCONSTANT a, b\n====\nI == INSTANCE Inner WITH b <- B, a <- [f |-> A, f |-> 1]",
      [
        ["line 5, col 31 to line 5, col 31", "Unknown operator: `B'."],
        ["line 5, col 46 to line 5, col 46", "Unknown operator: `A'."],
        ["line 5, col 49 to line 5, col 49", "Non-unique fields in constructor."],
      ],
    ],
    [
      "High(Op(_)) == Op(1)\nF(a) == a\nG(a, b) == a\nf == High(A) /\\ High(G) /\\ F(LAMBDA y : y) /\\ High(1) /\\ High(High)",
      [
        ["line 5, col 11 to line 5, col 11", "Unknown operator: `A'."],
        [
          "line 5, col 6 to line 5, col 12",
          "Argument number 1 to operator 'High' \nshould be a 1-parameter operator.",
        ],
        ["line 5, col 22 to line 5, col 22", "Expected arity 1 but found operator of arity 2."],
        [
          "line 5, col 17 to line 5, col 23",
          "Argument number 1 to operator 'High' \nshould be a 1-parameter operator.",
        ],
        [
          "line 5, col 30 to line 5, col 41",
          "LAMBDA expression used where an expression is required.",
        ],
        [
          "line 5, col 52 to line 5, col 52",
          "An expression appears as argument number 1 (counting from 1) to operator 'High', in a position an operator is required.",
        ],
        [
          "line 5, col 47 to line 5, col 53",
          "Argument number 1 to operator 'High' \nshould be a 1-parameter operator.",
        ],
        [
          "line 5, col 58 to line 5, col 67",
          "Argument number 1 to operator 'High' \nshould be a 1-parameter operator.",
        ],
      ],
    ],
    [
      "EXTENDS Naturals, Sequences\nTwo(a, b) == a\nf == LET G(y) == y IN G(1) + G\nP(Op(_)) == Op(Op) /\\ Op + 1\ng == SelectSeq(<<>>, Two) /\\ SelectSeq(<<>>, LAMBDA a, b : a)",
      [
        ["line 4, col 30 to line 4, col 30", "The operator G requires 1 arguments."],
        ["line 5, col 16 to line 5, col 17", "The operator Op requires 1 arguments."],
        ["line 5, col 23 to line 5, col 24", "The operator Op requires 1 arguments."],
        ["line 6, col 22 to line 6, col 24", "Expected arity 1 but found operator of arity 2."],
        [
          "line 6, col 6 to line 6, col 25",
          "Argument number 2 to operator 'SelectSeq' \nshould be a 1-parameter operator.",
        ],
        [
          "line 6, col 30 to line 6, col 38",
          "Lambda expression with arity 2 used as argument 2 of operator `SelectSeq', \nbut an operator of arity 1 is required.",
        ],
        [
          "line 6, col 30 to line 6, col 61",
          "Argument number 2 to operator 'SelectSeq' \nshould be a 1-parameter operator.",
        ],
      ],
    ],
    [
      "EXTENDS Integers, Sequences\n---- MODULE Inner ----\nH(Q(_)) == Q(1)\n====\nOp(Q(_, _)) == Q(1, 2)\nI == INSTANCE Inner\nA == Op(SUBSET) /\\ Op(-. ) /\\ I!H(+ ) /\\ SelectSeq(<<>>, + )\nB == LET L(Q(_)) == Q(1) IN L(\\cup)",
      [
        [
          "line 8, col 6 to line 8, col 7",
          "Operator with incorrect arity passed as argument. \nOperator 'SUBSET' of arity 1 is argument number 1 (counting from 1) to operator `line 6, col 1 to line 6, col 22 of module M', \nbut an operator of arity 2 was expected.",
        ],
        [
          "line 8, col 6 to line 8, col 15",
          "Argument number 1 to operator 'Op' \nshould be a 2-parameter operator.",
        ],
        [
          "line 8, col 20 to line 8, col 21",
          "Operator with incorrect arity passed as argument. \nOperator '-.' of arity 1 is argument number 1 (counting from 1) to operator `line 6, col 1 to line 6, col 22 of module M', \nbut an operator of arity 2 was expected.",
        ],
        [
          "line 8, col 20 to line 8, col 26",
          "Argument number 1 to operator 'Op' \nshould be a 2-parameter operator.",
        ],
        [
          "line 8, col 33 to line 8, col 33",
          "Operator with incorrect arity passed as argument. \nOperator '+' of arity 2 is argument number 1 (counting from 1) to operator `line 7, col 1 to line 7, col 19 of module M', \nbut an operator of arity 1 was expected.",
        ],
        [
          "line 8, col 31 to line 8, col 37",
          "Argument number 1 to operator 'I!H' \nshould be a 1-parameter operator.",
        ],
        [
          "line 8, col 42 to line 8, col 50",
          "Operator with incorrect arity passed as argument. \nOperator '+' of arity 2 is argument number 2 (counting from 1) to operator `line 53, col 1 to line 65, col 14 of module Sequences', \nbut an operator of arity 1 was expected.",
        ],
        [
          "line 8, col 42 to line 8, col 60",
          "Argument number 2 to operator 'SelectSeq' \nshould be a 1-parameter operator.",
        ],
        [
          "line 9, col 29 to line 9, col 29",
          "Operator with incorrect arity passed as argument. \nOperator '\\union' of arity 2 is argument number 1 (counting from 1) to operator `line 9, col 10 to line 9, col 24 of module M', \nbut an operator of arity 1 was expected.",
        ],
        [
          "line 9, col 29 to line 9, col 35",
          "Argument number 1 to operator 'L' \nshould be a 1-parameter operator.",
        ],
      ],
    ],
    [
      "---- MODULE Inner ----\nH(Op(_)) == Op(1)\nOne(a) == a\n====\nI == INSTANCE Inner\nINSTANCE Inner\nf == I!H(I!One) /\\ I!One(I!One) /\\ I!H(LAMBDA a, b : a) /\\ H(I!H) /\\ One(One)",
      [
        ["line 8, col 26 to line 8, col 30", "The operator I!One requires 1 arguments."],
        [
          "line 8, col 38 to line 8, col 38",
          "Lambda expression with arity 2 used as argument 1 of operator `I!H', \nbut an operator of arity 1 is required.",
        ],
        [
          "line 8, col 36 to line 8, col 55",
          "Argument number 1 to operator 'I!H' \nshould be a 1-parameter operator.",
        ],
        [
          "line 8, col 60 to line 8, col 65",
          "Argument number 1 to operator 'H' \nshould be a 1-parameter operator.",
        ],
        ["line 8, col 74 to line 8, col 76", "The operator One requires 1 arguments."],
      ],
    ],
    [
      "EXTENDS Naturals\nOne(a) == a\nf == One(\\cup) /\\ One(-.) /\\ One(SUBSET) /\\ One(1) + One",
      [
        ["line 4, col 10 to line 4, col 13", "The operator \\union requires 2 arguments."],
        [
          "line 4, col 23 to line 4, col 24",
          "Could not find declaration or definition of symbol '-.'.",
        ],
        ["line 4, col 34 to line 4, col 39", "The operator SUBSET requires 1 arguments."],
        ["line 4, col 54 to line 4, col 56", "The operator One requires 1 arguments."],
      ],
    ],
    [
      "One(a) == a\nf == One(UNCHANGED) /\\ One(') /\\ One(^+)",
      [
        ["line 3, col 10 to line 3, col 18", "The operator UNCHANGED requires 1 arguments."],
        ["line 3, col 28 to line 3, col 28", "The operator ' requires 1 arguments."],
        [
          "line 3, col 38 to line 3, col 39",
          "Could not find declaration or definition of symbol '^+'.",
        ],
      ],
    ],
    [
      "EXTENDS Integers\n---- MODULE Inner ----\nCONSTANT e, f, g, h\n====\nI == INSTANCE Inner WITH e <- +, f <- SUBSET, g <- ', h <- -.",
      [
        ["line 6, col 31 to line 6, col 31", "The operator + requires 2 arguments."],
        ["line 6, col 39 to line 6, col 44", "The operator SUBSET requires 1 arguments."],
        ["line 6, col 52 to line 6, col 52", "The operator ' requires 1 arguments."],
        ["line 6, col 60 to line 6, col 61", "The operator -. requires 1 arguments."],
      ],
    ],
    [
      "EXTENDS Naturals\nf == {'} /\\ <<', 1>> /\\ 1 + ' = 2 /\\ '(1, 2) /\\ ''",
      [
        ["line 3, col 7 to line 3, col 7", "The operator ' requires 1 arguments."],
        ["line 3, col 15 to line 3, col 15", "The operator ' requires 1 arguments."],
        ["line 3, col 29 to line 3, col 29", "The operator ' requires 1 arguments."],
        ["line 3, col 39 to line 3, col 44", "The operator ' requires 1 arguments."],
        ["line 3, col 49 to line 3, col 49", "The operator ' requires 1 arguments."],
      ],
    ],
    [
      "a ' == a",
      [
        ["line 2, col 1 to line 2, col 8", "Operator ' already defined or declared."],
        [
          "line 2, col 1 to line 2, col 8",
          "Symbol ' is a built-in operator, and cannot be redefined.",
        ],
      ],
    ],
    ...["[]", "<>", "ENABLED", "UNCHANGED"].map((name): [string, string[][]] => {
      const location = `line 2, col 1 to line 2, col ${name.length + 7}`;
      return [
        `${name} a == a`,
        [
          [location, `Operator ${name} already defined or declared.`],
          [location, `Symbol ${name} is a built-in operator, and cannot be redefined.`],
        ],
      ];
    }),
    ["A(A) == A", [["line 2, col 1 to line 2, col 9", "Operator A already defined or declared."]]],
    [
      "f == =(1, 2, 3)",
      [["line 2, col 7 to line 2, col 15", "The operator = requires 2 arguments."]],
    ],
    [
      "f == {^+} /\\ {-.} /\\ ^#(1) /\\ \\oplus(1, 2) /\\ {(+)} /\\ {=<} /\\ {\\circ} /\\ -.(1)",
      [
        ["line 2, col 7 to line 2, col 8", "Unknown operator: `^+'."],
        ["line 2, col 15 to line 2, col 16", "Unknown operator: `-.'."],
        ["line 2, col 22 to line 2, col 23", "Unknown operator: `^#'."],
        ["line 2, col 31 to line 2, col 36", "Unknown operator: `\\oplus'."],
        ["line 2, col 48 to line 2, col 50", "Unknown operator: `\\oplus'."],
        ["line 2, col 57 to line 2, col 58", "Unknown operator: `\\leq'."],
        ["line 2, col 65 to line 2, col 69", "Unknown operator: `\\o'."],
        ["line 2, col 75 to line 2, col 76", "Unknown operator: `-.'."],
      ],
    ],
    [
      "f == {\\cup} /\\ {\\cap} /\\ {#} /\\ {<=>} /\\ {\\land} /\\ {\\X} /\\ \\X(1) /\\ \\intersect(1)",
      [
        ["line 2, col 7 to line 2, col 10", "The operator \\union requires 2 arguments."],
        ["line 2, col 17 to line 2, col 20", "The operator \\intersect requires 2 arguments."],
        ["line 2, col 27 to line 2, col 27", "The operator /= requires 2 arguments."],
        ["line 2, col 34 to line 2, col 36", "The operator \\equiv requires 2 arguments."],
        ["line 2, col 43 to line 2, col 47", "The operator \\land requires 2 arguments."],
        ["line 2, col 54 to line 2, col 55", "The operator \\times requires 2 arguments."],
        ["line 2, col 63 to line 2, col 65", "The operator \\times requires 2 arguments."],
        ["line 2, col 80 to line 2, col 82", "The operator \\intersect requires 2 arguments."],
      ],
    ],
    [
      "a \\X b == 1\nf == LET a \\cap b == 1 IN 2",
      [
        ["line 2, col 1 to line 2, col 11", "Operator \\times already defined or declared."],
        [
          "line 2, col 1 to line 2, col 11",
          "Symbol \\times is a built-in operator, and cannot be redefined.",
        ],
        ["line 3, col 10 to line 3, col 22", "Operator \\intersect already defined or declared."],
        [
          "line 3, col 10 to line 3, col 22",
          "Symbol \\intersect is a built-in operator, and cannot be redefined.",
        ],
      ],
    ],
    [
      "f == '!x /\\ ^#!x /\\ \\cup!x /\\ -.!x /\\ ^+!x /\\ ^#(1)!x /\\ \\union!1 /\\ '(1)!1 /\\ \\X!1",
      [
        ["line 2, col 6 to line 2, col 6", "Cannot take subexpression of `''."],
        ["line 2, col 13 to line 2, col 16", "Unknown operator: `^#!x'."],
        ["line 2, col 21 to line 2, col 24", "Cannot take subexpression of `\\union'."],
        ["line 2, col 31 to line 2, col 34", "Unknown operator: `-.!x'."],
        ["line 2, col 39 to line 2, col 42", "Unknown operator: `^+!x'."],
        ["line 2, col 47 to line 2, col 53", "Unknown operator: `^#!x'."],
        ["line 2, col 58 to line 2, col 63", "Cannot take subexpression of `\\union'."],
        ["line 2, col 70 to line 2, col 70", "Cannot take subexpression of `''."],
        ["line 2, col 80 to line 2, col 81", "Cannot take subexpression of `\\times'."],
      ],
    ],
    [
      "a ^# == a = 1\nf == ^#!x /\\ ^#(2)!1 /\\ ^#!1",
      [
        ["line 3, col 6 to line 3, col 9", "The operator ^# requires 1 arguments."],
        ["line 3, col 25 to line 3, col 28", "The operator ^# requires 1 arguments."],
      ],
    ],
    [
      "CONSTANT c\nOp(p) == p!1 /\\ c!x /\\ TRUE!1 /\\ zz!1 /\\ (\\A z \\in {1} : z!x)",
      [
        ["line 3, col 10 to line 3, col 10", "Cannot take subexpression of `p'."],
        ["line 3, col 17 to line 3, col 17", "Cannot take subexpression of `c'."],
        ["line 3, col 24 to line 3, col 27", "Cannot take subexpression of `TRUE'."],
        ["line 3, col 34 to line 3, col 35", "Unknown operator: `zz'."],
        ["line 3, col 58 to line 3, col 58", "Cannot take subexpression of `z'."],
      ],
    ],
    [
      "CONSTANT c, Cop(_)\nI == INSTANCE Naturals\nOp(P1(_, _)) == Cop(LAMBDA p : p)!1 /\\ P1(G0, 0)!1!: /\\ zz(G1)!1 /\\ c(G2)!1 /\\ I!Nope(G3)!1",
      [
        ["line 4, col 17 to line 4, col 19", "Cannot take subexpression of `Cop'."],
        ["line 4, col 40 to line 4, col 41", "Cannot take subexpression of `P1'."],
        ["line 4, col 57 to line 4, col 58", "Unknown operator: `zz'."],
        ["line 4, col 69 to line 4, col 69", "Cannot take subexpression of `c'."],
        ["line 4, col 80 to line 4, col 85", "Unknown operator: `I!Nope'."],
      ],
    ],
    [
      "THEOREM T == TRUE\n<1>1. HIDE T\n<1>2. <1>1!G = <1>1!G(1)\n  OBVIOUS\n<1> QED",
      [
        ["line 4, col 7 to line 4, col 10", "Cannot take subexpression of `<1>1'."],
        ["line 4, col 16 to line 4, col 19", "Cannot take subexpression of `<1>1'."],
      ],
    ],
    [
      "Op == {LET L(a) == a IN L(1)}\nB == Op!1!M!N\nC == Op!1!M!1\nD == Op!1!M(1)",
      [
        ["line 3, col 11 to line 3, col 13", "Unknown operator: `M!N'."],
        ["line 4, col 11 to line 4, col 11", "Unknown operator: `M'."],
        ["line 5, col 11 to line 5, col 11", "Unknown operator: `M'."],
      ],
    ],
    [
      "CONSTANT c, f\nOp == [f EXCEPT ![1] = 2, ![2] = 3]\nOp2 == [f EXCEPT ![1] = 2]\nA == Op!1 /\\ Op!2 /\\ Op!3 /\\ Op!4 /\\ Op!>> /\\ Op2!>> /\\ Op!<< /\\ Op!@\nTHEOREM T == [f EXCEPT ![1] = 2] = f\nB == T!1!1 /\\ T!1!2 /\\ T!1!3 /\\ T!1!>> /\\ T!1!@\nTHEOREM U == ASSUME c PROVE [f EXCEPT ![1] = 2, ![2] = 3] = f\nC == U!2!1!1 /\\ U!2!1!2 /\\ U!2!1!4 /\\ U!2!1!>> /\\ U!2!1!@\nUSE U!2!1!2",
      [
        ["line 5, col 17 to line 5, col 17", exceptSelection],
        ["line 5, col 25 to line 5, col 25", exceptSelection],
        [
          "line 5, col 33 to line 5, col 33",
          "Nonexistent operand specified by `argument selector 4'.",
        ],
        ["line 5, col 41 to line 5, col 42", "Nonexistent operand specified by `>>'."],
        ["line 5, col 51 to line 5, col 52", exceptSelection],
        ["line 5, col 69 to line 5, col 69", "Nonexistent operand specified by `@'."],
        ["line 7, col 19 to line 7, col 19", exceptSelection],
        [
          "line 7, col 28 to line 7, col 28",
          "Nonexistent operand specified by `argument selector 3'.",
        ],
        ["line 7, col 37 to line 7, col 38", exceptSelection],
        ["line 7, col 47 to line 7, col 47", "Nonexistent operand specified by `@'."],
        ["line 9, col 23 to line 9, col 23", exceptSelection],
        [
          "line 9, col 34 to line 9, col 34",
          "Nonexistent operand specified by `argument selector 4'.",
        ],
        ["line 9, col 45 to line 9, col 46", "Nonexistent operand specified by `>>'."],
        ["line 9, col 57 to line 9, col 57", "Nonexistent operand specified by `@'."],
        ["line 10, col 11 to line 10, col 11", exceptSelection],
      ],
    ],
    [
      "CONSTANT c\nRECURSIVE S, U(_)\nA == S!lab /\\ U(1)!lab /\\ U!lab /\\ U(1, 2)!lab /\\ U(LAMBDA p : p)!lab /\\ U(S)!lab(c)\nB == U!1 /\\ U(1, 2)!1 /\\ U(LAMBDA p : p)!1 /\\ (LET RECURSIVE T IN T!lab) /\\ (LET RECURSIVE V(_) IN V!lab!1)",
      [
        [
          "line 4, col 6 to line 4, col 6",
          "Subexpression of  `S' used inside the operator's definition.",
        ],
        [
          "line 4, col 15 to line 4, col 15",
          "Subexpression of  `U' used inside the operator's definition.",
        ],
        ["line 4, col 27 to line 4, col 31", "The operator U requires 1 arguments."],
        ["line 4, col 37 to line 4, col 42", "The operator U requires 1 arguments."],
        [
          "line 4, col 53 to line 4, col 64",
          "LAMBDA expression used where an expression is required.",
        ],
        [
          "line 4, col 51 to line 4, col 51",
          "Subexpression of  `U' used inside the operator's definition.",
        ],
        [
          "line 4, col 74 to line 4, col 74",
          "Subexpression of  `U' used inside the operator's definition.",
        ],
        ["line 5, col 6 to line 5, col 8", "The operator U requires 1 arguments."],
        ["line 5, col 14 to line 5, col 19", "The operator U requires 1 arguments."],
        [
          "line 5, col 28 to line 5, col 39",
          "LAMBDA expression used where an expression is required.",
        ],
        [
          "line 5, col 26 to line 5, col 26",
          "Subexpression of  `U' used inside the operator's definition.",
        ],
        [
          "line 5, col 62 to line 5, col 62",
          "Symbol T declared in RECURSIVE statement but not defined.",
        ],
        [
          "line 5, col 67 to line 5, col 67",
          "Subexpression of  `T' used inside the operator's definition.",
        ],
        [
          "line 5, col 92 to line 5, col 95",
          "Symbol V declared in RECURSIVE statement but not defined.",
        ],
        ["line 5, col 100 to line 5, col 106", "The operator V requires 1 arguments."],
        [
          "line 6, col 1 to line 6, col 10",
          "A VARIABLE declaration may not appear within a recursive definition section.",
        ],
        [
          "line 3, col 11 to line 3, col 11",
          "Symbol S declared in RECURSIVE statement but not defined.",
        ],
        [
          "line 3, col 14 to line 3, col 17",
          "Symbol U declared in RECURSIVE statement but not defined.",
        ],
      ],
    ],
    [
      "CONSTANT c\nOp1 == {c, lab:: c} \\cap {LET L == c IN L}\nOp2(a) == {a, LET K(b) == b IN K(1)}\nA == Op1!1!lab /\\ Op1!<<!lab /\\ Op1!2!L /\\ Op1!2!1!L /\\ Op2(1)!2!1!K /\\ Op1!1!2!lab",
      [
        ["line 5, col 10 to line 5, col 10", letSelector],
        ["line 5, col 23 to line 5, col 24", letSelector],
        ["line 5, col 37 to line 5, col 37", letSelector],
        ["line 5, col 66 to line 5, col 66", letSelector],
        ["line 5, col 79 to line 5, col 79", letSelector],
      ],
    ],
    [
      "CONSTANT c\nOp0(a0, P1(_, _)) == l1:: a0\nOp3(P(_, _)) == {LET L(G(_)) == lab:: G(1) IN L(P)}\nA == Op0(c, 1)!l1 /\\ Op3(LAMBDA p : p)!1!1 /\\ Op3(Op0)!<<!L(c)!lab",
      [
        ["line 4, col 49 to line 4, col 49", "Expected arity 1 but found operator of arity 2."],
        [
          "line 4, col 47 to line 4, col 50",
          "Argument number 1 to operator 'L' \nshould be a 1-parameter operator.",
        ],
        [
          "line 5, col 13 to line 5, col 13",
          "An expression appears as argument number 2 (counting from 1) to operator 'Op0', in a position an operator is required.",
        ],
        [
          "line 5, col 6 to line 5, col 17",
          "Argument number 2 to operator 'LAMBDA' \nshould be a 2-parameter operator.",
        ],
        [
          "line 5, col 22 to line 5, col 24",
          "Lambda expression with arity 1 used as argument 1 of operator `Op3', \nbut an operator of arity 2 is required.",
        ],
        [
          "line 5, col 22 to line 5, col 42",
          "Argument number 1 to operator 'LAMBDA' \nshould be a 2-parameter operator.",
        ],
        ["line 5, col 61 to line 5, col 61", "Expected arity 1 but found operator of arity 0."],
        [
          "line 5, col 47 to line 5, col 66",
          "Argument number 1 to operator 'LAMBDA' \nshould be a 2-parameter operator.",
        ],
        [
          "line 5, col 47 to line 5, col 66",
          "Argument number 2 to operator 'LAMBDA' \nshould be a 1-parameter operator.",
        ],
      ],
    ],
    [
      "CONSTANT c\nOp1(a0) == {a0}\nOp == {c, Op1(LAMBDA p : p)}\nA == Op!2!1!1 /\\ Op!2!1 /\\ Op!2",
      [
        [
          "line 4, col 15 to line 4, col 26",
          "LAMBDA expression used where an expression is required.",
        ],
        [
          "line 5, col 11 to line 5, col 11",
          "An unexpected null node specified by 'argument selector 1'.\nThis is probably due to a previous error.",
        ],
        [
          "line 5, col 23 to line 5, col 23",
          "An unexpected null node specified by 'argument selector 1'.\nThis is probably due to a previous error.",
        ],
      ],
    ],
    [
      "Op1 == {1}\nA == -Op1!1!: /\\ Op1!1^+",
      [
        [
          "line 3, col 6 to line 3, col 6",
          "Could not find declaration or definition of symbol '-.'.",
        ],
        ["line 3, col 6 to line 3, col 13", "Couldn't resolve prefix operator symbol `-.'."],
        [
          "line 3, col 23 to line 3, col 24",
          "Could not find declaration or definition of symbol '^+'.",
        ],
        ["line 3, col 18 to line 3, col 24", "Couldn't resolve postfix operator symbol `^+'."],
      ],
    ],
    [
      "---- MODULE Inner ----\nJ(a, Q(_)) == Q(a)\n====\nI0 == INSTANCE Inner\nRECURSIVE Rec1\nRec1(a0) == I0!J(Rec1, LAMBDA y : y)!<<\nVARIABLE z\nOp(a, Q(_)) == lab :: Q(a)\nA == Op(1, LAMBDA z : z)!lab",
      [
        [
          "line 7, col 1 to line 7, col 39",
          "Definition of Rec1 has different arity than its RECURSIVE declaration.",
        ],
        [
          "line 7, col 18 to line 7, col 21",
          "Wrong number of arguments (0) given to operator 'Rec1', \nwhich requires 1 arguments.",
        ],
        [
          "line 10, col 19 to line 10, col 19",
          "Multiply-defined symbol 'z': this definition or declaration conflicts \nwith the one at line 8, col 10 to line 8, col 10 of module M.",
        ],
      ],
    ],
    [
      "THEOREM T == \\A a \\in {1} : \\E b \\in {2} : a = b\nUSE T!@\nA == T!(1)!(2) /\\ T!@!@ /\\ T!(1)!@ /\\ T!(1)!(2, 3)\nOp == \\A a \\in {1}, b \\in {2} : a = b\nB == Op!(1) /\\ Op!(1, 2)!1",
      [
        ["line 3, col 5 to line 3, col 7", "Expected 1 arguments but found 0."],
        ["line 4, col 19 to line 4, col 23", "Expected 2 arguments but found 0."],
        ["line 4, col 28 to line 4, col 34", "Expected 2 arguments but found 1."],
        [
          "line 4, col 45 to line 4, col 50",
          "Selector with 2 argument(s) used for quantifier with 1 bound identifier(s).",
        ],
        [
          "line 6, col 9 to line 6, col 11",
          "Selector with 1 argument(s) used for quantifier with 2 bound identifier(s).",
        ],
      ],
    ],
    [
      "---- MODULE L2 ----\nTHEOREM T2 == ASSUME NEW q PROVE q\n====\n---- MODULE L1 ----\nJ1 == INSTANCE L2\n====\nINSTANCE L1\nE == J1!T2!: /\\ J1!T2!1 /\\ J1!T2!2\nF == J1!G!1",
      [
        ["line 9, col 6 to line 9, col 12", "Selected ASSUME/PROVE instead of expression."],
        [
          "line 9, col 17 to line 9, col 23",
          "Selected a NEW declaration as an expression or operator.",
        ],
        [
          "line 9, col 34 to line 9, col 34",
          "Accessing ASSUME/PROVE clause within the scope of a declaration\n from outside that declaration's scope.",
        ],
        ["line 10, col 6 to line 10, col 9", "Unknown operator: `J1!G'."],
      ],
    ],
    [
      "EXTENDS Naturals\n---- MODULE In ----\nCONSTANT c\nTHEOREM T == t :: (c = 1)\nTHEOREM U == ASSUME NEW y PROVE y = c\n====\nI0 == INSTANCE In WITH c <- 1\nD == LET K == INSTANCE In WITH c <- 1 IN K!U!1\nTHEOREM ASSUME NEW e PROVE LET K == INSTANCE In WITH c <- e IN K!T!1 /\\ K!U!:\nTHEOREM TRUE\n<1> K == INSTANCE In WITH c <- 1\n<1>1. K!T!: /\\ K!U!1\n  OBVIOUS\n<1> QED",
      [
        [
          "line 9, col 42 to line 9, col 46",
          "Selected a NEW declaration as an expression or operator.",
        ],
        ["line 10, col 73 to line 10, col 77", "Selected ASSUME/PROVE instead of expression."],
        [
          "line 13, col 16 to line 13, col 20",
          "Selected a NEW declaration as an expression or operator.",
        ],
      ],
    ],
    [
      "THEOREM TRUE\n<1>1. s :: (LET a == 1 IN a = 1)\n  OBVIOUS\n<1>2. <1>1!2 /\\ <1>1!s!1 /\\ <1>1!s!2\n  OBVIOUS\n<1>3. LET b == 1 IN b = 1\n  OBVIOUS\n<1>4. <1>3!1 /\\ <1>3!>> /\\ <1>3!1!3\n  OBVIOUS\n<1> QED",
      [
        ["line 5, col 12 to line 5, col 12", "A LET/IN expression has only one operand."],
        ["line 5, col 36 to line 5, col 36", "A LET/IN expression has only one operand."],
        ["line 9, col 22 to line 9, col 23", "A LET/IN expression has only one operand."],
        [
          "line 9, col 35 to line 9, col 35",
          "Nonexistent operand specified by `argument selector 3'.",
        ],
      ],
    ],
    [
      "VARIABLE z\n---- MODULE Inner ----\nCONSTANT c\nVARIABLE y\na \\star b == c\nD(p) == y\nE == c\n====\nI == INSTANCE Inner WITH c <- z, y <- z\nU == I!\\star(1, 2)!1\nV == I!D(1)!1\nW == I!E!1",
      [
        [
          "line 11, col 20 to line 11, col 20",
          "Nonexistent operand specified by `argument selector 1'.",
        ],
        [
          "line 12, col 13 to line 12, col 13",
          "Choosing operand `argument selector 1' of subexpression with no operands.",
        ],
        [
          "line 13, col 10 to line 13, col 10",
          "Nonexistent operand specified by `argument selector 1'.",
        ],
      ],
    ],
    [
      "---- MODULE In ----\nCONSTANT k\nD5 == (D5!1)\n====\nI == INSTANCE In WITH k <- 1\nJ(p) == INSTANCE In WITH k <- p\nE == I!D5!2\nF == J(TRUE)!D5!2",
      [
        ["line 4, col 8 to line 4, col 9", "Unknown operator: `D5'."],
        ...["line 8, col 11 to line 8, col 11", "line 9, col 17 to line 9, col 17"].map(
          (location) => [
            location,
            "Choosing operand `argument selector 2' of subexpression with no operands.",
          ],
        ),
      ],
    ],
    [
      "THEOREM T == t :: (T!t)\nD == t :: Undefined\nE == T!1 /\\ D!1 /\\ T!1!1\nTHEOREM U == u :: (U!1)\nF == U!1",
      [
        ["line 2, col 20 to line 2, col 22", "Unknown operator: `T!t'."],
        ["line 3, col 11 to line 3, col 19", "Unknown operator: `Undefined'."],
        ["line 4, col 8 to line 4, col 8", noOperands],
        ["line 4, col 15 to line 4, col 15", noOperands],
        ["line 4, col 22 to line 4, col 22", noOperands],
        ["line 5, col 20 to line 5, col 20", "Unknown operator: `U'."],
        ["line 6, col 8 to line 6, col 8", noOperands],
      ],
    ],
    [
      "VARIABLE y\nASSUME AS == TRUE\nOp == {y, y', AS}\nA == Op!1!1 /\\ Op!2!1!1 /\\ Op!3!1\nTHEOREM T == TRUE\n<1>1. TRUE OBVIOUS\n<1>2. {<1>1, 1} OBVIOUS\n<1>3. <1>2!1!1 OBVIOUS\n<1>4. QED",
      [
        ["line 5, col 11 to line 5, col 11", noOperands],
        ["line 5, col 23 to line 5, col 23", noOperands],
        ["line 5, col 33 to line 5, col 33", noOperands],
        ["line 9, col 14 to line 9, col 14", noOperands],
      ],
    ],
    [
      "CONSTANT c, F(_, _)\nOp1(a0) == {a0}\nOp == {Undef, F(1), Op1(LAMBDA p : p), c!1, @}\nA == Op!1!1 /\\ Op!2!1 /\\ Op!3!1!1 /\\ Op!4!1 /\\ Op!5!1\nB == Op!1 /\\ Op!2 /\\ Op!3!1 /\\ Op!4 /\\ Op!5\nTHEOREM U == ASSUME c PROVE {Undef, F(2)}\nC == U!2!1!1 /\\ U!2!2!1",
      [
        ["line 4, col 8 to line 4, col 12", "Unknown operator: `Undef'."],
        ["line 4, col 16 to line 4, col 18", "The operator F requires 2 arguments."],
        [
          "line 4, col 25 to line 4, col 36",
          "LAMBDA expression used where an expression is required.",
        ],
        ["line 4, col 40 to line 4, col 40", "Cannot take subexpression of `c'."],
        ["line 4, col 45 to line 4, col 45", "@ used where its meaning is not defined."],
        ["line 5, col 11 to line 5, col 11", noOperands],
        ["line 5, col 21 to line 5, col 21", noOperands],
        [
          "line 5, col 31 to line 5, col 31",
          "An unexpected null node specified by 'argument selector 1'.\nThis is probably due to a previous error.",
        ],
        ["line 5, col 43 to line 5, col 43", noOperands],
        ["line 5, col 53 to line 5, col 53", noOperands],
        [
          "line 6, col 27 to line 6, col 27",
          "An unexpected null node specified by 'argument selector 1'.\nThis is probably due to a previous error.",
        ],
        ["line 7, col 30 to line 7, col 34", "Unknown operator: `Undef'."],
        ["line 7, col 38 to line 7, col 40", "The operator F requires 2 arguments."],
        ["line 8, col 12 to line 8, col 12", noOperands],
        ["line 8, col 23 to line 8, col 23", noOperands],
      ],
    ],
    [
      "CONSTANT c\nRECURSIVE R(_, _), Q(_), P(_, _)\nA == R(c, R)!1!@ /\\ Q(Q)!1 /\\ P(P, LAMBDA p : p)!1\nR(a, b) == a\nQ(a) == Q(a) /\\ Q(Q)!1\nP == c",
      [
        ["line 4, col 11 to line 4, col 11", "The operator R requires 2 arguments."],
        [
          "line 4, col 6 to line 4, col 6",
          "Subexpression of  `R' used inside the operator's definition.",
        ],
        ["line 4, col 23 to line 4, col 23", "The operator Q requires 1 arguments."],
        [
          "line 4, col 21 to line 4, col 21",
          "Subexpression of  `Q' used inside the operator's definition.",
        ],
        ["line 4, col 33 to line 4, col 33", "The operator P requires 2 arguments."],
        [
          "line 4, col 36 to line 4, col 47",
          "LAMBDA expression used where an expression is required.",
        ],
        [
          "line 4, col 31 to line 4, col 31",
          "Subexpression of  `P' used inside the operator's definition.",
        ],
        ["line 6, col 19 to line 6, col 19", "The operator Q requires 1 arguments."],
        [
          "line 6, col 17 to line 6, col 17",
          "Subexpression of  `Q' used inside the operator's definition.",
        ],
        [
          "line 7, col 1 to line 7, col 6",
          "Definition of P has different arity than its RECURSIVE declaration.",
        ],
      ],
    ],
    [
      "CONSTANT _ <= _\na =< b == 1",
      [
        ["line 3, col 1 to line 3, col 11", "Operator \\leq already defined or declared."],
        [
          "line 3, col 1 to line 3, col 11",
          "Multiply-defined symbol '\\leq': this definition or declaration conflicts \nwith the one at line 2, col 10 to line 2, col 15 of module M.",
        ],
      ],
    ],
    [
      "---- MODULE Inner ----\nCONSTANT a\nB == a\nC(p) == a\nTHEOREM T == TRUE\n====\nK(q) == INSTANCE Inner WITH a <- q\nF == K!B = U1 /\\ K(1)!C = U2 /\\ K(1, 2)!B = U3 /\\ K!C(1, 2) = U4\nG == LET L(q) == INSTANCE Inner WITH a <- q IN L!B = U5 /\\ L(1)!C(2, 3) = U6\nUSE K!T, K(1)!T, U7",
      [
        ["line 9, col 6 to line 9, col 8", "The operator K requires 1 arguments."],
        ["line 9, col 12 to line 9, col 13", "Unknown operator: `U1'."],
        ["line 9, col 18 to line 9, col 23", "The operator K!C requires 1 arguments."],
        ["line 9, col 27 to line 9, col 28", "Unknown operator: `U2'."],
        ["line 9, col 34 to line 9, col 39", "The operator K requires 1 arguments."],
        ["line 9, col 45 to line 9, col 46", "Unknown operator: `U3'."],
        ["line 9, col 51 to line 9, col 59", "The operator K requires 1 arguments."],
        ["line 9, col 63 to line 9, col 64", "Unknown operator: `U4'."],
        ["line 10, col 48 to line 10, col 50", "The operator L requires 1 arguments."],
        ["line 10, col 54 to line 10, col 55", "Unknown operator: `U5'."],
        ["line 10, col 66 to line 10, col 71", "The operator L!C requires 1 arguments."],
        ["line 10, col 75 to line 10, col 76", "Unknown operator: `U6'."],
        ["line 11, col 5 to line 11, col 7", "The operator K requires 1 arguments."],
        ["line 11, col 18 to line 11, col 19", "Unknown operator: `U7'."],
      ],
    ],
    [
      "---- MODULE Full ----\nG == 1\nH(h) == h\n====\n---- MODULE Inner ----\nL(a) == INSTANCE Full\n====\nJ(b) == INSTANCE Inner\nF == J(1)!L(2)!G = U1 /\\ J!L(2)!G = U2 /\\ J(1)!L(2, 3)!G = U3 /\\ J(1)!L!G = U4 /\\ J(1)!L(2)!H(3, 4) = U5",
      [
        ["line 10, col 20 to line 10, col 21", "Unknown operator: `U1'."],
        ["line 10, col 26 to line 10, col 33", "The operator J requires 1 arguments."],
        ["line 10, col 37 to line 10, col 38", "Unknown operator: `U2'."],
        ["line 10, col 49 to line 10, col 54", "The operator J!L requires 1 arguments."],
        ["line 10, col 60 to line 10, col 61", "Unknown operator: `U3'."],
        ["line 10, col 66 to line 10, col 73", "The operator J!L requires 1 arguments."],
        ["line 10, col 77 to line 10, col 78", "Unknown operator: `U4'."],
        ["line 10, col 94 to line 10, col 99", "The operator J!L!H requires 1 arguments."],
        ["line 10, col 103 to line 10, col 104", "Unknown operator: `U5'."],
      ],
    ],
    [
      "THEOREM TRUE\n<1>1. CASE TRUE\n  <2>1. TRUE BY <1>1, <1>2\n  <2>2. QED BY <2>1\n<1>2. TRUE BY <2>1, <1>3\n<1>3. QED BY <1>1, <1>2, <1>3, <1>9",
      [
        ["line 4, col 23 to line 4, col 26", "Unknown operator: `<1>2'."],
        ["line 6, col 15 to line 6, col 18", "Unknown operator: `<2>1'."],
        ["line 6, col 21 to line 6, col 24", "Unknown operator: `<1>3'."],
        ["line 7, col 32 to line 7, col 35", "Unknown operator: `<1>9'."],
      ],
    ],
    [
      "EXTENDS Naturals\na ⊕ b == a + b\nA == ⟨1, 2⟩ ∘ U1\nB == ∀ y ∈ ℕ : y ≥ 0 ⇒ y ⁺\nC == ⊕ ∪ {1 ‥ 2, 1 ⊕ 2}\nM == INSTANCE Naturals\nD == M ! ⊕(1, 2)",
      [
        [
          "line 4, col 13 to line 4, col 13",
          "Could not find declaration or definition of symbol '∘'.",
        ],
        ["line 4, col 6 to line 4, col 16", "Couldn't resolve infix operator symbol `∘'."],
        ["line 5, col 12 to line 5, col 12", "Unknown operator: `ℕ'."],
        [
          "line 5, col 26 to line 5, col 26",
          "Could not find declaration or definition of symbol '⁺'.",
        ],
        ["line 5, col 24 to line 5, col 26", "Couldn't resolve postfix operator symbol `⁺'."],
        ["line 6, col 6 to line 6, col 6", "The operator \\oplus requires 2 arguments."],
        ["line 8, col 6 to line 8, col 10", "Unknown operator: `M!\\oplus'."],
      ],
    ],
    [
      "K(a) == LET C(b) == a IN C(1)\nHigh(Op(_)) == Op(1)\nM(a) == INSTANCE Naturals\nA == High(K(1)!C) /\\ U1\nB == High(M(1)!+)",
      [
        ["line 5, col 11 to line 5, col 11", "Selector `K' should not have argument(s)."],
        [
          "line 5, col 6 to line 5, col 17",
          "Argument number 1 to operator 'High' \nshould be a 1-parameter operator.",
        ],
        ["line 5, col 22 to line 5, col 23", "Unknown operator: `U1'."],
        ["line 6, col 11 to line 6, col 11", "Selector `M' should not have argument(s)."],
        [
          "line 6, col 6 to line 6, col 17",
          "Argument number 1 to operator 'High' \nshould be a 1-parameter operator.",
        ],
      ],
    ],
    [
      "THEOREM TRUE\n<1>1. USE TRUE\n<1>2. DEFINE G == 1\n<1>3. TRUE BY <1>1, <1>2, U1\n<1>4. <1>1\n  OBVIOUS\n<1>5. HIDE <1>4\n<1> QED BY <1>5",
      [
        ["line 5, col 15 to line 5, col 18", "Step number of non-fact used as a fact"],
        ["line 5, col 21 to line 5, col 24", "Step number of non-fact used as a fact"],
        ["line 5, col 27 to line 5, col 28", "Unknown operator: `U1'."],
        [
          "line 6, col 7 to line 6, col 10",
          "Step number of non-expression step used as an expression.",
        ],
        ["line 9, col 12 to line 9, col 15", "Step number of non-fact used as a fact"],
      ],
    ],
    [
      'EXTENDS _Possible\nOp(a) == a\nf == _CheckName(Op) /\\ _Track(LAMBDA a : a, "n") /\\ _Track(1)',
      [
        ["line 4, col 17 to line 4, col 18", "The operator Op requires 1 arguments."],
        [
          "line 4, col 31 to line 4, col 42",
          "LAMBDA expression used where an expression is required.",
        ],
        ["line 4, col 59 to line 4, col 61", "The operator _Track requires 2 arguments."],
      ],
    ],
    [
      "M == INSTANCE Naturals\nf == M!+!1 /\\ M!+(1)!1 /\\ M!zz!1",
      [
        ["line 3, col 6 to line 3, col 10", "The operator M!+ requires 2 arguments."],
        ["line 3, col 18 to line 3, col 20", "The operator M!+ requires 2 arguments."],
        ["line 3, col 27 to line 3, col 30", "Unknown operator: `M!zz'."],
      ],
    ],
    [
      "Op(a) == a + zz\nS(a) == {zz + 1}\nL == 1\nT == <<1, 2>>\nf == Op(2)!1 /\\ S(2)!1 /\\ Op(2)!: /\\ Op(2)!<< /\\ L!1 /\\ T!3",
      [
        [
          "line 2, col 12 to line 2, col 12",
          "Could not find declaration or definition of symbol '+'.",
        ],
        ["line 2, col 10 to line 2, col 15", "Couldn't resolve infix operator symbol `+'."],
        [
          "line 3, col 13 to line 3, col 13",
          "Could not find declaration or definition of symbol '+'.",
        ],
        ["line 3, col 10 to line 3, col 15", "Couldn't resolve infix operator symbol `+'."],
        [
          "line 6, col 12 to line 6, col 12",
          "Subexpression selection failed, probably due to an error in the selected expression.",
        ],
        [
          "line 6, col 22 to line 6, col 22",
          "An unexpected null node specified by 'argument selector 1'.\nThis is probably due to a previous error.",
        ],
        [
          "line 6, col 33 to line 6, col 33",
          "An unexpected null node specified by ':'.\nThis is probably due to a previous error.",
        ],
        [
          "line 6, col 44 to line 6, col 45",
          "Subexpression selection failed, probably due to an error in the selected expression.",
        ],
        [
          "line 6, col 52 to line 6, col 52",
          "Selecting subexpression of expression that has none.",
        ],
        [
          "line 6, col 59 to line 6, col 59",
          "Nonexistent operand specified by `argument selector 3'.",
        ],
      ],
    ],
    [
      "Id(a) == a\na^+ == a\nB == [1]\nF == (zz + 1)[2 ++ 3]\nP == Id(^+)\nD == [1].a\nf == B!1 /\\ F!1 /\\ P!1 /\\ D!1",
      [
        ["line 4, col 6 to line 4, col 6", "Unsupported expression type `['."],
        [
          "line 5, col 10 to line 5, col 10",
          "Could not find declaration or definition of symbol '+'.",
        ],
        ["line 5, col 7 to line 5, col 12", "Couldn't resolve infix operator symbol `+'."],
        ["line 6, col 9 to line 6, col 10", "The operator ^+ requires 1 arguments."],
        ["line 7, col 6 to line 7, col 6", "Unsupported expression type `['."],
        [
          "line 8, col 8 to line 8, col 8",
          "Subexpression selection failed, probably due to an error in the selected expression.",
        ],
        [
          "line 8, col 15 to line 8, col 15",
          "Subexpression selection failed, probably due to an error in the selected expression.",
        ],
        [
          "line 8, col 22 to line 8, col 22",
          "An unexpected null node specified by 'argument selector 1'.\nThis is probably due to a previous error.",
        ],
        [
          "line 8, col 29 to line 8, col 29",
          "An unexpected null node specified by 'argument selector 1'.\nThis is probably due to a previous error.",
        ],
      ],
    ],
    [
      "Id(a) == a\nP == Id(SUBSET)\nf == P!1",
      [
        ["line 3, col 9 to line 3, col 14", "The operator SUBSET requires 1 arguments."],
        [
          "line 4, col 8 to line 4, col 8",
          "An unexpected null node specified by 'argument selector 1'.\nThis is probably due to a previous error.",
        ],
      ],
    ],
  ])("reports %j at the range SANY reports", async (source, errors) => {
    await expect(checkNames(source)).rejects.toThrow(
      createSanyError(
        errors.map((entry) => ({ location: `${entry[0]} of module M`, message: entry[1] })),
      ),
    );
  });

  it("checks the arguments of an operator a LET instantiates against its parameters like SANY", async () => {
    await expect(
      check({
        source: [
          "---- MODULE M ----",
          "Inc(a) == a",
          "f == LET I == INSTANCE Inner IN I!Op(3) /\\ I!Two(LAMBDA a : a, Inc)",
          "g == LET S == INSTANCE Sequences IN S!SelectSeq(<<>>, 3)",
          "h == LET I == INSTANCE Inner S == INSTANCE Sequences IN I!Op(LAMBDA a : a) = S!SelectSeq(<<1>>, LAMBDA a : a = 1)",
          "VARIABLE x",
          "Init == x = 0",
          "Next == x' = x",
          "====",
        ].join("\n"),
        config: "INIT Init\nNEXT Next",
        loadModule: (name) =>
          name === "Inner"
            ? "---- MODULE Inner ----\nOp(F(_)) == F(1)\nTwo(a, b) == a\n===="
            : undefined,
      }),
    ).rejects.toThrow(
      createSanyError(
        [
          [
            "line 3, col 38 to line 3, col 38",
            "An expression appears as argument number 1 (counting from 1) to operator 'I!Op', in a position an operator is required.",
          ],
          [
            "line 3, col 33 to line 3, col 39",
            "Argument number 1 to operator 'I!Op' \nshould be a 1-parameter operator.",
          ],
          [
            "line 3, col 50 to line 3, col 61",
            "LAMBDA expression used where an expression is required.",
          ],
          ["line 3, col 64 to line 3, col 66", "The operator Inc requires 1 arguments."],
          [
            "line 4, col 55 to line 4, col 55",
            "An expression appears as argument number 2 (counting from 1) to operator 'S!SelectSeq', in a position an operator is required.",
          ],
          [
            "line 4, col 37 to line 4, col 56",
            "Argument number 2 to operator 'S!SelectSeq' \nshould be a 1-parameter operator.",
          ],
        ].map((entry) => ({ location: `${entry[0]} of module M`, message: entry[1] })),
      ),
    );
  });

  it.each<[string, [string, string][]]>([
    [
      "G(a, b) == a\nOp0(P0(_, _), a1) == P0(a1, a1)\nf == Op0((G), 1)",
      [
        [
          "line 4, col 10 to line 4, col 12",
          "An expression appears as argument number 1 (counting from 1) to operator 'Op0', in a position an operator is required.",
        ],
        [
          "line 4, col 6 to line 4, col 16",
          "Argument number 1 to operator 'Op0' \nshould be a 2-parameter operator.",
        ],
      ],
    ],
    [
      "G(a, b) == a\nOp0(P0(_, _), a1) == P0(a1, a1)\nf == Op0(((G)), 1)",
      [
        [
          "line 4, col 10 to line 4, col 14",
          "An expression appears as argument number 1 (counting from 1) to operator 'Op0', in a position an operator is required.",
        ],
        [
          "line 4, col 6 to line 4, col 18",
          "Argument number 1 to operator 'Op0' \nshould be a 2-parameter operator.",
        ],
      ],
    ],
    [
      "EXTENDS Naturals\nH(a, b) == a + b\nD == H(1, 2)\nOp0(P0(_), a1) == P0(a1)\nf == Op0((D!1), 1)",
      [
        [
          "line 6, col 10 to line 6, col 14",
          "An expression appears as argument number 1 (counting from 1) to operator 'Op0', in a position an operator is required.",
        ],
        [
          "line 6, col 6 to line 6, col 18",
          "Argument number 1 to operator 'Op0' \nshould be a 1-parameter operator.",
        ],
      ],
    ],
    [
      "---- MODULE Inner ----\nCONSTANT F(_)\n====\nG(a) == a\nI == INSTANCE Inner WITH F <- (G)",
      [
        [
          "line 6, col 31 to line 6, col 33",
          "Arity 1 operator (not an expression) is expected \nto substitute for CONSTANT 'F'.",
        ],
        [
          "In module --TLA+ BUILTINS--",
          "An operator must be substituted for symbol 'F', and it must have arity 1.",
        ],
      ],
    ],
  ])(
    "reports an operator in parentheses, which SANY reads as an expression, in %j",
    async (source, errors) => {
      await expect(checkNames(source)).rejects.toThrow(
        createSanyError(
          errors.map((error) => ({
            location: error[0].startsWith("In module") ? error[0] : `${error[0]} of module M`,
            message: error[1],
          })),
        ),
      );
    },
  );

  it("reports @ as an unknown operator where an operator argument is required, as SANY's selectorToNode does", async () => {
    await expect(
      checkNames(
        "G(a, b) == a\nOp0(P0(_, _), a1) == P0(a1, a1)\nf == [[i \\in {1} |-> i] EXCEPT ![1] = Op0(@, 1)]",
      ),
    ).rejects.toThrow(
      createSanyError([
        {
          location: "line 4, col 43 to line 4, col 43 of module M",
          message: "Unknown operator: `@'.",
        },
        {
          location: "line 4, col 39 to line 4, col 47 of module M",
          message: "Argument number 1 to operator 'Op0' \nshould be a 2-parameter operator.",
        },
      ]),
    );
  });

  const INSTANCED_THEOREMS = [
    "EXTENDS Naturals",
    "F(a) == {a}",
    "F2(a, b) == {a, b}",
    "---- MODULE Inner ----",
    "CONSTANT d, Op2(_)",
    "THEOREM T3 == Op2(d) = Op2(d)",
    "====",
    "---- MODULE Pure ----",
    "CONSTANT c, Op(_)",
    "I(H(_)) == INSTANCE Inner WITH d <- c, Op2 <- H",
    "THEOREM T == Op(c) = Op(c)",
    "THEOREM TAP == ASSUME c = c PROVE Op(c) = Op(c)",
    "ASSUME A == Op(c) = Op(c)",
    "====",
    "P(G(_)) == INSTANCE Pure WITH c <- 1, Op <- G",
  ].join("\n");

  it("passes operators to the parameters of an instance whose theorems a spec selects like SANY", async () => {
    const result = await checkNames(
      [
        INSTANCED_THEOREMS,
        "D1 == P(F)!T",
        "D2 == P(F)!A",
        "D3 == P(LAMBDA a : {a})!T",
        "D4 == P(F)!I(F)!T3",
        "D5 == P(F)!TAP",
        "D6 == LET L(G(_)) == INSTANCE Pure WITH c <- 1, Op <- G IN L(F)!T",
        "H(Z(_)) == 1",
        "D7 == H(P!T)",
        "THEOREM X == TRUE BY P(F)!T",
        "USE P(F)!T",
      ].join("\n"),
    );
    expect(result.status).toBe("success");
  });

  it.each([
    [
      "D == P(1)!T",
      "line 17, col 8 to line 17, col 8",
      "An expression appears as argument number 1 (counting from 1) to operator 'P', in a position an operator is required.",
    ],
    [
      "D == P(1)!A",
      "line 17, col 8 to line 17, col 8",
      "An expression appears as argument number 1 (counting from 1) to operator 'P', in a position an operator is required.",
    ],
    [
      "D == P(F2)!T",
      "line 17, col 8 to line 17, col 9",
      "Expected arity 1 but found operator of arity 2.",
    ],
    [
      "D == P(LAMBDA a, b : {a})!T",
      "line 17, col 6 to line 17, col 6",
      "Lambda expression with arity 2 used as argument 1 of operator `P', \nbut an operator of arity 1 is required.",
    ],
    [
      "D == P(\\cup)!T",
      "line 17, col 6 to line 17, col 6",
      "Operator with incorrect arity passed as argument. \nOperator '\\union' of arity 2 is argument number 1 (counting from 1) to operator `line 16, col 1 to line 16, col 45 of module M', \nbut an operator of arity 1 was expected.",
    ],
    [
      "D == P(F)!I(1)!T3",
      "line 17, col 13 to line 17, col 13",
      "An expression appears as argument number 2 (counting from 1) to operator 'P!I', in a position an operator is required.",
    ],
    [
      "D == P(F)!I(LAMBDA a, b : {a})!T3",
      "line 17, col 11 to line 17, col 11",
      "Lambda expression with arity 2 used as argument 2 of operator `P!I', \nbut an operator of arity 1 is required.",
    ],
    [
      "D == P(F)!I(\\cup)!T3",
      "line 17, col 11 to line 17, col 11",
      "Operator with incorrect arity passed as argument. \nOperator '\\union' of arity 2 is argument number 2 (counting from 1) to operator `line 16, col 1 to line 16, col 45 of module M', \nbut an operator of arity 1 was expected.",
    ],
    [
      "D == LET L(G(_)) == INSTANCE Pure WITH c <- 1, Op <- G IN L(1)!T",
      "line 17, col 61 to line 17, col 61",
      "An expression appears as argument number 1 (counting from 1) to operator 'L', in a position an operator is required.",
    ],
    [
      "D == LET L(G(_)) == INSTANCE Pure WITH c <- 1, Op <- G IN L(\\cup)!T",
      "line 17, col 59 to line 17, col 59",
      "Operator with incorrect arity passed as argument. \nOperator '\\union' of arity 2 is argument number 1 (counting from 1) to operator `line 17, col 10 to line 17, col 54 of module M', \nbut an operator of arity 1 was expected.",
    ],
    [
      "THEOREM X == TRUE BY P(1)!T",
      "line 17, col 24 to line 17, col 24",
      "An expression appears as argument number 1 (counting from 1) to operator 'P', in a position an operator is required.",
    ],
    [
      "THEOREM X == TRUE BY P(F2)!T",
      "line 17, col 24 to line 17, col 25",
      "Expected arity 1 but found operator of arity 2.",
    ],
    [
      "USE P(1)!T",
      "line 17, col 7 to line 17, col 7",
      "An expression appears as argument number 1 (counting from 1) to operator 'P', in a position an operator is required.",
    ],
  ])(
    "checks %j against the parameters of the instance it selects a theorem from like SANY",
    async (uses, location, message) => {
      await expect(checkNames(`${INSTANCED_THEOREMS}\n${uses}`)).rejects.toThrow(
        createSanyError([{ location: `${location} of module M`, message }]),
      );
    },
  );

  const INSTANCE_PREFIXES = [
    "EXTENDS Naturals",
    "F(a) == {a}",
    "F2(a, b) == {a, b}",
    "---- MODULE Inner ----",
    "CONSTANT d, Op2(_)",
    "THEOREM T3 == Op2(d) = Op2(d)",
    "E3 == Op2(d)",
    "====",
    "---- MODULE Pure ----",
    "CONSTANT c, Op(_)",
    "I(H(_)) == INSTANCE Inner WITH d <- c, Op2 <- H",
    "J == INSTANCE Inner WITH d <- c, Op2 <- Op",
    "THEOREM T == Op(c) = Op(c)",
    "E == Op(c)",
    "E2(z) == Op(z)",
    "====",
    "P(G(_)) == INSTANCE Pure WITH c <- 1, Op <- G",
  ].join("\n");

  it("passes operators to the parameters of an instance whose definitions and subexpressions a spec selects like SANY", async () => {
    const result = await checkNames(
      [
        INSTANCE_PREFIXES,
        "D1 == P(F)!E",
        "D2 == P(F)!E2(1)",
        "D3 == P(F)!I(F)!E3",
        "D4 == P(F)!T!1",
        "D5 == P(F)!E!1",
        "D6 == P(F)!J!T3",
        "D7 == P(F)!I(F)!E3!1",
        "THEOREM X == TRUE BY P(F)!T",
      ].join("\n"),
    );
    expect(result.status).toBe("success");
  });

  it.each([
    [
      "D == P(1)!Use",
      [
        [
          "line 19, col 8 to line 19, col 8",
          "An expression appears as argument number 1 (counting from 1) to operator 'P', in a position an operator is required.",
        ],
        ["line 19, col 6 to line 19, col 13", "Unknown operator: `P!Use'."],
      ],
    ],
    [
      "D == P(F2)!Use",
      [
        ["line 19, col 8 to line 19, col 9", "Expected arity 1 but found operator of arity 2."],
        ["line 19, col 6 to line 19, col 14", "Unknown operator: `P!Use'."],
      ],
    ],
    [
      "D == P(\\cup)!Use",
      [
        [
          "line 19, col 6 to line 19, col 6",
          "Operator with incorrect arity passed as argument. \nOperator '\\union' of arity 2 is argument number 1 (counting from 1) to operator `line 18, col 1 to line 18, col 45 of module M', \nbut an operator of arity 1 was expected.",
        ],
        ["line 19, col 6 to line 19, col 16", "Unknown operator: `P!Use'."],
      ],
    ],
    [
      "D == P(F)!I(1)!Nope",
      [
        [
          "line 19, col 13 to line 19, col 13",
          "An expression appears as argument number 2 (counting from 1) to operator 'P!I', in a position an operator is required.",
        ],
        ["line 19, col 6 to line 19, col 19", "Unknown operator: `P!I!Nope'."],
      ],
    ],
    [
      "THEOREM X == TRUE BY P(1)!Use",
      [
        [
          "line 19, col 24 to line 19, col 24",
          "An expression appears as argument number 1 (counting from 1) to operator 'P', in a position an operator is required.",
        ],
        ["line 19, col 22 to line 19, col 29", "Unknown operator: `P!Use'."],
      ],
    ],
    [
      "USE P(\\cup)!Use",
      [
        [
          "line 19, col 5 to line 19, col 5",
          "Operator with incorrect arity passed as argument. \nOperator '\\union' of arity 2 is argument number 1 (counting from 1) to operator `line 18, col 1 to line 18, col 45 of module M', \nbut an operator of arity 1 was expected.",
        ],
        ["line 19, col 5 to line 19, col 15", "Unknown operator: `P!Use'."],
      ],
    ],
    [
      "D == LET L(G(_)) == INSTANCE Pure WITH c <- 1, Op <- G IN L(1)!Use",
      [
        [
          "line 19, col 61 to line 19, col 61",
          "An expression appears as argument number 1 (counting from 1) to operator 'L', in a position an operator is required.",
        ],
        ["line 19, col 59 to line 19, col 66", "Unknown operator: `L!Use'."],
      ],
    ],
    [
      "D == P(\\cup)!I",
      [
        [
          "line 19, col 6 to line 19, col 6",
          "Operator with incorrect arity passed as argument. \nOperator '\\union' of arity 2 is argument number 1 (counting from 1) to operator `line 18, col 1 to line 18, col 45 of module M', \nbut an operator of arity 1 was expected.",
        ],
        ["line 19, col 6 to line 19, col 14", "The operator P!I requires 1 arguments."],
      ],
    ],
    [
      "D == P(F)!I",
      [["line 19, col 6 to line 19, col 11", "The operator P!I requires 1 arguments."]],
    ],
    [
      "D == P(\\cup)!I(F, F)",
      [
        [
          "line 19, col 6 to line 19, col 6",
          "Operator with incorrect arity passed as argument. \nOperator '\\union' of arity 2 is argument number 1 (counting from 1) to operator `line 18, col 1 to line 18, col 45 of module M', \nbut an operator of arity 1 was expected.",
        ],
        ["line 19, col 15 to line 19, col 20", "The operator P!I requires 1 arguments."],
      ],
    ],
    [
      "USE P(1)!I",
      [
        [
          "line 19, col 7 to line 19, col 7",
          "An expression appears as argument number 1 (counting from 1) to operator 'P', in a position an operator is required.",
        ],
        ["line 19, col 5 to line 19, col 10", "The operator P!I requires 1 arguments."],
      ],
    ],
    [
      "D == P(\\cup)!I(F)",
      [
        [
          "line 19, col 6 to line 19, col 6",
          "Operator with incorrect arity passed as argument. \nOperator '\\union' of arity 2 is argument number 1 (counting from 1) to operator `line 18, col 1 to line 18, col 45 of module M', \nbut an operator of arity 1 was expected.",
        ],
        ["line 19, col 14 to line 19, col 14", "Operator name P!I is incomplete."],
      ],
    ],
    [
      "D == P(F)!I(\\cup)",
      [
        [
          "line 19, col 11 to line 19, col 11",
          "Operator with incorrect arity passed as argument. \nOperator '\\union' of arity 2 is argument number 2 (counting from 1) to operator `line 18, col 1 to line 18, col 45 of module M', \nbut an operator of arity 1 was expected.",
        ],
        ["line 19, col 11 to line 19, col 11", "Operator name P!I is incomplete."],
      ],
    ],
    [
      "D == P(\\cup)!J",
      [
        [
          "line 19, col 6 to line 19, col 6",
          "Operator with incorrect arity passed as argument. \nOperator '\\union' of arity 2 is argument number 1 (counting from 1) to operator `line 18, col 1 to line 18, col 45 of module M', \nbut an operator of arity 1 was expected.",
        ],
        ["line 19, col 14 to line 19, col 14", "Operator name P!J is incomplete."],
      ],
    ],
    [
      "D == P(\\cup)!I!T3",
      [
        [
          "line 19, col 6 to line 19, col 6",
          "Operator with incorrect arity passed as argument. \nOperator '\\union' of arity 2 is argument number 1 (counting from 1) to operator `line 18, col 1 to line 18, col 45 of module M', \nbut an operator of arity 1 was expected.",
        ],
        ["line 19, col 6 to line 19, col 17", "The operator P!I requires 1 arguments."],
      ],
    ],
    [
      "D == P(\\cup)!E(1)",
      [
        [
          "line 19, col 6 to line 19, col 6",
          "Operator with incorrect arity passed as argument. \nOperator '\\union' of arity 2 is argument number 1 (counting from 1) to operator `line 18, col 1 to line 18, col 45 of module M', \nbut an operator of arity 1 was expected.",
        ],
        ["line 19, col 15 to line 19, col 17", "The operator P!E requires 0 arguments."],
      ],
    ],
    [
      "D == P(1)!E2",
      [
        [
          "line 19, col 8 to line 19, col 8",
          "An expression appears as argument number 1 (counting from 1) to operator 'P', in a position an operator is required.",
        ],
        ["line 19, col 6 to line 19, col 12", "The operator P!E2 requires 1 arguments."],
      ],
    ],
    [
      "THEOREM X == TRUE BY P(\\cup)!T(1)",
      [
        [
          "line 19, col 22 to line 19, col 22",
          "Operator with incorrect arity passed as argument. \nOperator '\\union' of arity 2 is argument number 1 (counting from 1) to operator `line 18, col 1 to line 18, col 45 of module M', \nbut an operator of arity 1 was expected.",
        ],
        ["line 19, col 31 to line 19, col 33", "The operator P!T requires 0 arguments."],
      ],
    ],
    [
      "D == P(1)!E",
      [
        [
          "line 19, col 8 to line 19, col 8",
          "An expression appears as argument number 1 (counting from 1) to operator 'P', in a position an operator is required.",
        ],
        [
          "line 19, col 6 to line 19, col 11",
          "Argument number 1 to operator 'P!E' \nshould be a 1-parameter operator.",
        ],
      ],
    ],
    [
      "D == P(\\cup)!E",
      [
        [
          "line 19, col 6 to line 19, col 6",
          "Operator with incorrect arity passed as argument. \nOperator '\\union' of arity 2 is argument number 1 (counting from 1) to operator `line 18, col 1 to line 18, col 45 of module M', \nbut an operator of arity 1 was expected.",
        ],
        [
          "line 19, col 6 to line 19, col 14",
          "Argument number 1 to operator 'P!E' \nshould be a 1-parameter operator.",
        ],
      ],
    ],
    [
      "D == P(\\cup)!Nope!1",
      [
        [
          "line 19, col 6 to line 19, col 6",
          "Operator with incorrect arity passed as argument. \nOperator '\\union' of arity 2 is argument number 1 (counting from 1) to operator `line 18, col 1 to line 18, col 45 of module M', \nbut an operator of arity 1 was expected.",
        ],
        ["line 19, col 6 to line 19, col 17", "Unknown operator: `P!Nope'."],
      ],
    ],
    [
      "D == P(1)!E2!1",
      [
        [
          "line 19, col 8 to line 19, col 8",
          "An expression appears as argument number 1 (counting from 1) to operator 'P', in a position an operator is required.",
        ],
        ["line 19, col 6 to line 19, col 14", "The operator P!E2 requires 1 arguments."],
      ],
    ],
    [
      "D == P(1)!I!E3!1",
      [
        [
          "line 19, col 8 to line 19, col 8",
          "An expression appears as argument number 1 (counting from 1) to operator 'P', in a position an operator is required.",
        ],
        ["line 19, col 6 to line 19, col 16", "The operator P!I requires 1 arguments."],
      ],
    ],
    [
      "D == P(1)!<<",
      [
        [
          "line 19, col 8 to line 19, col 8",
          "An expression appears as argument number 1 (counting from 1) to operator 'P', in a position an operator is required.",
        ],
        ["line 19, col 6 to line 19, col 6", "Unknown operator: `P'."],
      ],
    ],
    [
      "D == P(1)!T!1",
      [
        [
          "line 19, col 8 to line 19, col 8",
          "An expression appears as argument number 1 (counting from 1) to operator 'P', in a position an operator is required.",
        ],
        [
          "line 19, col 6 to line 19, col 13",
          "Argument number 1 to operator 'LAMBDA' \nshould be a 1-parameter operator.",
        ],
      ],
    ],
    [
      "D == P(\\cup)!E!1",
      [
        [
          "line 19, col 6 to line 19, col 6",
          "Operator with incorrect arity passed as argument. \nOperator '\\union' of arity 2 is argument number 1 (counting from 1) to operator `line 18, col 1 to line 18, col 45 of module M', \nbut an operator of arity 1 was expected.",
        ],
        [
          "line 19, col 6 to line 19, col 16",
          "Argument number 1 to operator 'LAMBDA' \nshould be a 1-parameter operator.",
        ],
      ],
    ],
    [
      "D == P(1)!T!3",
      [
        [
          "line 19, col 8 to line 19, col 8",
          "An expression appears as argument number 1 (counting from 1) to operator 'P', in a position an operator is required.",
        ],
        [
          "line 19, col 13 to line 19, col 13",
          "Nonexistent operand specified by `argument selector 3'.",
        ],
      ],
    ],
    [
      "D == P(1)!I(\\cup)!E3!2",
      [
        [
          "line 19, col 8 to line 19, col 8",
          "An expression appears as argument number 1 (counting from 1) to operator 'P', in a position an operator is required.",
        ],
        [
          "line 19, col 11 to line 19, col 11",
          "Operator with incorrect arity passed as argument. \nOperator '\\union' of arity 2 is argument number 2 (counting from 1) to operator `line 18, col 1 to line 18, col 45 of module M', \nbut an operator of arity 1 was expected.",
        ],
        [
          "line 19, col 22 to line 19, col 22",
          "Nonexistent operand specified by `argument selector 2'.",
        ],
      ],
    ],
    [
      "D == P(1)!E2!:",
      [
        [
          "line 19, col 8 to line 19, col 8",
          "An expression appears as argument number 1 (counting from 1) to operator 'P', in a position an operator is required.",
        ],
        ["line 19, col 6 to line 19, col 14", "The operator P!E2 requires 1 arguments."],
      ],
    ],
  ])(
    "checks the arguments of each instance in %j before the error after them like SANY",
    async (uses, errors) => {
      await expect(checkNames(`${INSTANCE_PREFIXES}\n${uses}`)).rejects.toThrow(
        createSanyError(
          errors.map((error) => ({ location: `${error[0]} of module M`, message: error[1] })),
        ),
      );
    },
  );

  it.each([
    ["P(F)!E2", "line 22, col 28 to line 22, col 28", "Selector `P' should not have argument(s)."],
    ["F(1)!1", "line 22, col 28 to line 22, col 28", "Selector `F' should not have argument(s)."],
    [
      "P(\\cup)!E2",
      "line 22, col 28 to line 22, col 28",
      "Selector `P' should not have argument(s).",
    ],
    ["P(1)!Use", "line 22, col 28 to line 22, col 28", "Selector `P' should not have argument(s)."],
    [
      "P(F)!I(F)!E3",
      "line 22, col 28 to line 22, col 28",
      "Selector `P' should not have argument(s).",
    ],
    [
      "P!I(F)!E3",
      "line 22, col 30 to line 22, col 30",
      "Selector `I' should not have argument(s).",
    ],
    [
      "F!(1)",
      "line 22, col 30 to line 22, col 32",
      "Selector `!(...)' should not have argument(s).",
    ],
    ["P(F)!E!1", "line 22, col 28 to line 22, col 28", "Selector `P' should not have argument(s)."],
  ])(
    "reports a selector with arguments in %j, substituted for an operator constant, like SANY",
    async (substitute, location, message) => {
      await expect(
        checkNames(
          `${INSTANCE_PREFIXES}\n---- MODULE W ----\nCONSTANT K(_)\n====\nWW == INSTANCE W WITH K <- ${substitute}`,
        ),
      ).rejects.toThrow(
        createSanyError([
          { location: `${location} of module M`, message },
          {
            location: "In module --TLA+ BUILTINS--",
            message: "An operator must be substituted for symbol 'K', and it must have arity 1.",
          },
        ]),
      );
    },
  );

  it.each([
    ["I == INSTANCE Other WITH Op2 <- E27", "line 5, col 33 to line 5, col 35"],
    ["I == INSTANCE Other WITH Op2 <- E26!1", "line 5, col 33 to line 5, col 37"],
    ["I == LET L == INSTANCE Other WITH Op2 <- E27 IN L!Use", "line 5, col 42 to line 5, col 44"],
    ["I == LET L == INSTANCE Other WITH Op2 <- E26!1 IN L!Use", "line 5, col 42 to line 5, col 46"],
    ["Op2(G(_), y) == G(y)\nI == INSTANCE Other", "line 6, col 1 to line 6, col 19"],
    [
      "I == LET Op2(G(_), y) == G(y)\n         L == INSTANCE Other\n     IN L!Use",
      "line 6, col 10 to line 6, col 28",
    ],
  ])(
    "rejects %j, which substitutes an operator with an operator parameter for an operator constant, as SANY rejects one of the wrong arity",
    async (definition, location) => {
      await expect(
        check({
          source: `---- MODULE M ----\nH(K(_)) == K(1)\nE26(G(_)) == H(G)\nE27(G(_), y) == G(y)\n${definition}\nVARIABLE x\nInit == x = 0\nNext == x' = x\n====`,
          config: "INIT Init\nNEXT Next",
          loadModule: (name) =>
            name === "Other"
              ? "---- MODULE Other ----\nCONSTANT Op2(_, _)\nUse == Op2(1, 2)\n===="
              : undefined,
        }),
      ).rejects.toThrow(
        createSanyError([
          {
            location: `${location} of module M`,
            message: "An operator must be substituted for symbol 'Op2', and it must have arity 2.",
          },
        ]),
      );
    },
  );

  const checkImplicitSubstitution = (definitions: string, declaration: string) =>
    check({
      source: `---- MODULE M ----\n${definitions}\nVARIABLE x\nInit == x = 0\nNext == x' = x\n====`,
      config: "INIT Init\nNEXT Next",
      loadModule: (name) =>
        new Map([
          ["N", `---- MODULE N ----\n${declaration}\n====`],
          ["Z", "---- MODULE Z ----\nZz == 1\n===="],
        ]).get(name),
    });

  it.each([
    [
      "CONSTANT X(_)\nINSTANCE N",
      "CONSTANT X",
      [
        [
          "line 3, col 1 to line 3, col 10 of module M",
          "Operator used with the wrong number of arguments.",
        ],
      ],
    ],
    [
      "CONSTANT X(_)\nINSTANCE N WITH X <- X",
      "VARIABLE X",
      [
        [
          "line 3, col 1 to line 3, col 22 of module M",
          "Operator used with the wrong number of arguments.",
        ],
        ["line 3, col 22 to line 3, col 22 of module M", "The operator X requires 1 arguments."],
      ],
    ],
    [
      "THEOREM ASSUME NEW CONSTANT X(_) PROVE LET J == INSTANCE N IN TRUE",
      "CONSTANT X",
      [
        [
          "line 2, col 44 to line 2, col 58 of module M",
          "Operator used with the wrong number of arguments.",
        ],
      ],
    ],
    [
      "X == INSTANCE Z\nJ == INSTANCE N",
      "CONSTANT X",
      [
        [
          "line 3, col 1 to line 3, col 15 of module M",
          "Module instance identifier where operator should be.",
        ],
      ],
    ],
    [
      "X == INSTANCE Z\nY == LET J == INSTANCE N IN TRUE",
      "VARIABLE X",
      [
        [
          "line 3, col 10 to line 3, col 24 of module M",
          "Module instance identifier where operator should be.",
        ],
      ],
    ],
    [
      "X == INSTANCE Z\nJ == INSTANCE N",
      "CONSTANT X(_)",
      [
        [
          "line 3, col 1 to line 3, col 15 of module M",
          "An operator must be substituted for symbol 'X', and it must have arity 1.",
        ],
      ],
    ],
    [
      "X(p) == INSTANCE Z\nINSTANCE N WITH X <- X",
      "CONSTANT X(_)",
      [
        ["line 3, col 22 to line 3, col 22 of module M", "Operator name X is incomplete."],
        [
          "In module --TLA+ BUILTINS--",
          "An operator must be substituted for symbol 'X', and it must have arity 1.",
        ],
      ],
    ],
  ])(
    "rejects the implicit substitution in %j for N's %s as SANY's SymbolNode#match does",
    async (definitions, declaration, errors) => {
      await expect(checkImplicitSubstitution(definitions, declaration)).rejects.toThrow(
        createSanyError(errors.map((error) => ({ location: error[0], message: error[1] }))),
      );
    },
  );

  it("accepts an operator parameter for N's CONSTANT X, which SANY's FormalParamNode#match never rejects", async () => {
    await expect(
      checkImplicitSubstitution("P(X(_)) == INSTANCE N", "CONSTANT X"),
    ).resolves.toMatchObject({ status: "success" });
  });

  it("rejects a module instance of the right arity substituted for an operator constant, where SANY throws a NullPointerException", async () => {
    await expect(
      checkImplicitSubstitution("X(p) == INSTANCE Z\nJ == INSTANCE N", "CONSTANT X(_)"),
    ).rejects.toThrow(
      createSanyError([
        {
          location: "line 3, col 1 to line 3, col 15 of module M",
          message: "An operator must be substituted for symbol 'X', and it must have arity 1.",
        },
      ]),
    );
  });

  const checkOperatorSubstitute = (instance: string, other: string) =>
    check({
      source: `---- MODULE M ----\nEXTENDS Naturals\nAp2(F(_, _)) == F(1, 2)\nD9(k) == Ap2(LAMBDA a, b : a + b + k)\nJ == INSTANCE Pure\nP(n) == INSTANCE Pure\n${instance}\nVARIABLE x\nInit == x = 0\nNext == x' = x\n====`,
      config: "INIT Init\nNEXT Next",
      loadModule: (name) =>
        new Map([
          [
            "Pure",
            "---- MODULE Pure ----\nEXTENDS Naturals\nE28(a, b) == a + b\nAp2(F(_, _)) == F(1, 2)\nD8 == Ap2(LAMBDA a, b : a + b)\nD9(k) == Ap2(LAMBDA a, b : a + b + k)\n====",
          ],
          ["Inner", "---- MODULE Inner ----\nCONSTANT Op(_, _)\nUseOp == Op(5, 6)\n===="],
          ["Other", other],
        ]).get(name),
    });

  const OPERATOR_USES =
    "---- MODULE Other ----\nCONSTANT Op2(_, _)\nAp(F(_, _)) == F(3, 4)\nUse == Op2(1, 2)\nPass == Ap(Op2)\nLam == Ap(LAMBDA a, b : Op2(b, a))\nInLet == LET G(a) == Op2(a, a) IN G(1)\nN == INSTANCE Inner WITH Op <- Op2\n====";

  const OPERATOR_ARITY_ERROR = {
    location: "In module --TLA+ BUILTINS--",
    message: "An operator must be substituted for symbol 'Op2', and it must have arity 2.",
  };

  it.each([
    ["D9(5)!1", "line 7, col 33 to line 7, col 34", "Selector `D9' should not have argument(s)."],
    ["J!D9(5)!1", "line 7, col 35 to line 7, col 36", "Selector `D9' should not have argument(s)."],
    ["P(1)!E28", "line 7, col 33 to line 7, col 33", "Selector `P' should not have argument(s)."],
    ["P(1)!D8!1", "line 7, col 33 to line 7, col 33", "Selector `P' should not have argument(s)."],
    [
      "1 + 2",
      "line 7, col 33 to line 7, col 37",
      "Arity 2 operator (not an expression) is expected \nto substitute for CONSTANT 'Op2'.",
    ],
  ])(
    "reports SANY's errors for the module-level substitute %s of an operator constant that the instanced module applies, passes and instances",
    async (substitute, location, message) => {
      await expect(
        checkOperatorSubstitute(`O == INSTANCE Other WITH Op2 <- ${substitute}`, OPERATOR_USES),
      ).rejects.toThrow(
        createSanyError([{ location: `${location} of module M`, message }, OPERATOR_ARITY_ERROR]),
      );
    },
  );

  it("reports every error of a module with rejected operator substitutes, as SANY does", async () => {
    await expect(
      checkOperatorSubstitute(
        "Bad == 1 + before\nO == INSTANCE Other WITH Op2 <- D9(5)!1\nO2 == INSTANCE Other WITH Op2 <- P(2)!E28\nINSTANCE Other WITH Op2 <- D9(6)!1\nTotal == O!Use + after",
        OPERATOR_USES,
      ),
    ).rejects.toThrow(
      createSanyError([
        {
          location: "line 7, col 12 to line 7, col 17 of module M",
          message: "Unknown operator: `before'.",
        },
        {
          location: "line 8, col 33 to line 8, col 34 of module M",
          message: "Selector `D9' should not have argument(s).",
        },
        OPERATOR_ARITY_ERROR,
        {
          location: "line 9, col 34 to line 9, col 34 of module M",
          message: "Selector `P' should not have argument(s).",
        },
        {
          location: "line 10, col 28 to line 10, col 29 of module M",
          message: "Selector `D9' should not have argument(s).",
        },
        {
          location: "line 11, col 18 to line 11, col 22 of module M",
          message: "Unknown operator: `after'.",
        },
      ]),
    );
  });

  it("reports a rejected operator substitute after the instanced module's own arity error, as SANY does", async () => {
    await expect(
      checkOperatorSubstitute(
        "O == INSTANCE Other WITH Op2 <- D9(5)!1",
        "---- MODULE Other ----\nCONSTANT Op2(_, _)\nUse == Op2(1, 2)\nWrong == Op2(1)\n====",
      ),
    ).rejects.toThrow(
      createSanyError([
        {
          location: "line 4, col 13 to line 4, col 15 of module Other",
          message: "The operator Op2 requires 2 arguments.",
        },
        {
          location: "line 7, col 33 to line 7, col 34 of module M",
          message: "Selector `D9' should not have argument(s).",
        },
        OPERATOR_ARITY_ERROR,
      ]),
    );
  });

  it.each([
    ["c(G(_)) == G(1)\nI == INSTANCE Other", "line 3, col 1 to line 3, col 19"],
    [
      "I == LET c(G(_)) == G(1)\n         L == INSTANCE Other\n     IN L!Use",
      "line 3, col 10 to line 3, col 28",
    ],
  ])(
    "reports only the missing arguments of %j, which implicitly substitutes a definition with an operator parameter for a constant, as SANY does",
    async (definition, location) => {
      await expect(
        check({
          source: `---- MODULE M ----\n${definition}\nVARIABLE x\nInit == x = 0\nNext == x' = x\n====`,
          config: "INIT Init\nNEXT Next",
          loadModule: (name) =>
            name === "Other" ? "---- MODULE Other ----\nCONSTANT c\nUse == c\n====" : undefined,
        }),
      ).rejects.toThrow(
        createSanyError([
          {
            location: `${location} of module M`,
            message:
              "Wrong number of arguments (0) given to operator 'c', \nwhich requires 1 arguments.",
          },
        ]),
      );
    },
  );

  it.each([
    [
      "---- MODULE P ----\nCONSTANT ba, ab\nVARIABLE v\n====\nK == INSTANCE P",
      6,
      [
        "Substitution missing for symbol v declared at line 4, col 10 to line 4, col 10 of module M \nand instantiated in module M.",
        "Substitution missing for symbol ab declared at line 3, col 14 to line 3, col 15 of module M \nand instantiated in module M.",
        "Substitution missing for symbol ba declared at line 3, col 10 to line 3, col 11 of module M \nand instantiated in module M.",
      ],
    ],
    [
      "---- MODULE P ----\nCONSTANT c, d\n====\nK == INSTANCE P",
      5,
      [
        "Substitution missing for symbol d declared at line 3, col 13 to line 3, col 13 of module M \nand instantiated in module M.",
        "Substitution missing for symbol c declared at line 3, col 10 to line 3, col 10 of module M \nand instantiated in module M.",
      ],
    ],
    [
      "---- MODULE P ----\nCONSTANT Foo, Bar, Baz\n====\nFoo(a) == a\nBar(a) == a\nBaz(a) == a\nK == INSTANCE P",
      8,
      ["Bar", "Baz", "Foo"].map(
        (name) =>
          `Wrong number of arguments (0) given to operator '${name}', \nwhich requires 1 arguments.`,
      ),
    ],
    [
      "---- MODULE P ----\nCONSTANT c(_), d(_)\n====\nc == 1\nd == 2\nK == INSTANCE P",
      7,
      ["d", "c"].map(
        (name) => `An operator must be substituted for symbol '${name}', and it must have arity 1.`,
      ),
    ],
  ])(
    "reports the errors of the instance in %j in the order of the instanced module's symbol table, as SANY does",
    async (source, line, messages) => {
      await expect(checkNames(source)).rejects.toThrow(
        createSanyError(
          messages.map((message) => ({
            location: `line ${line}, col 1 to line ${line}, col 15 of module M`,
            message,
          })),
        ),
      );
    },
  );

  it.each<[string, [string, string][]]>([
    [
      "EXTENDS Naturals\nH(a, b) == a + b\nD == H(1, 2)\nOp0(P0(_), a1) == P0(a1)\nf == Op0(D!1, 1)",
      [
        ["line 6, col 10 to line 6, col 12", "Expected arity 1 but found operator of arity 0."],
        [
          "line 6, col 6 to line 6, col 16",
          "Argument number 1 to operator 'Op0' \nshould be a 1-parameter operator.",
        ],
      ],
    ],
    [
      "EXTENDS Naturals\nD == 3 + 1\nOp0(P0(_), a1) == P0(a1)\nf == Op0(D!:, 1)",
      [
        ["line 5, col 10 to line 5, col 12", "Expected arity 1 but found operator of arity 0."],
        [
          "line 5, col 6 to line 5, col 16",
          "Argument number 1 to operator 'Op0' \nshould be a 1-parameter operator.",
        ],
      ],
    ],
    [
      "EXTENDS Naturals\nH(a, b) == a + b\nD(p) == H(p, 2)\nOp0(P0(_), a1) == P0(a1)\nf == Op0(D(1)!1, 1)",
      [
        ["line 6, col 10 to line 6, col 10", "Selector `D' should not have argument(s)."],
        [
          "line 6, col 6 to line 6, col 19",
          "Argument number 1 to operator 'Op0' \nshould be a 1-parameter operator.",
        ],
      ],
    ],
    [
      "EXTENDS Naturals\nD == \\A z \\in {1} : z > 0\nOp0(P0(_), a1) == P0(a1)\nf == Op0(D!(1), 1)",
      [
        ["line 5, col 12 to line 5, col 14", "Selector `!(...)' should not have argument(s)."],
        [
          "line 5, col 6 to line 5, col 18",
          "Argument number 1 to operator 'Op0' \nshould be a 1-parameter operator.",
        ],
      ],
    ],
    [
      "EXTENDS Naturals\nD == {3 + 1}\nE == {D!1, 0}\nOp0(P0(_), a1) == P0(a1)\nf == Op0(E!1, 1)",
      [
        ["line 6, col 10 to line 6, col 12", "Expected arity 1 but found operator of arity 0."],
        [
          "line 6, col 6 to line 6, col 16",
          "Argument number 1 to operator 'Op0' \nshould be a 1-parameter operator.",
        ],
      ],
    ],
    [
      "EXTENDS Naturals\nD == {3 + 1}\nOp0(P0(_), a1) == P0(a1)\nf == LET E == {D!1, 0} IN Op0(E!1, 1)",
      [
        ["line 5, col 31 to line 5, col 33", "Expected arity 1 but found operator of arity 0."],
        [
          "line 5, col 27 to line 5, col 37",
          "Argument number 1 to operator 'Op0' \nshould be a 1-parameter operator.",
        ],
      ],
    ],
  ])(
    "checks a selection without parameters as an operator argument in %j like SANY",
    async (source, errors) => {
      await expect(checkNames(source)).rejects.toThrow(
        createSanyError(
          errors.map((error) => ({ location: `${error[0]} of module M`, message: error[1] })),
        ),
      );
    },
  );

  it.each([
    [
      "a constant",
      "I0 == INSTANCE Inner WITH F <- LAMBDA c : 1",
      "line 3, col 39 to line 3, col 39",
      "c",
      "line 2, col 10 to line 2, col 10",
    ],
    [
      "a parameter of the instance",
      "I0(p) == INSTANCE Inner WITH F <- LAMBDA p : 1",
      "line 3, col 42 to line 3, col 42",
      "p",
      "line 3, col 4 to line 3, col 4",
    ],
    [
      "an earlier definition",
      "G == 1\nI0 == INSTANCE Inner WITH F <- LAMBDA G : 1",
      "line 4, col 39 to line 4, col 39",
      "G",
      "line 3, col 1 to line 3, col 6",
    ],
    [
      "an earlier instance",
      "J == INSTANCE Inner WITH F <- LAMBDA q : 1\nI0 == INSTANCE Inner WITH F <- LAMBDA J : 1",
      "line 4, col 39 to line 4, col 39",
      "J",
      "line 3, col 1 to line 3, col 42",
    ],
  ])(
    "rejects a LAMBDA parameter of a substitution named after %s",
    async (_value, body, location, name, existing) => {
      await expect(
        check({
          source: `---- MODULE M ----\nCONSTANT c\n${body}\n====\n`,
          config: "",
          loadModule: (module) =>
            module === "Inner" ? "---- MODULE Inner ----\nCONSTANT F(_)\n====\n" : undefined,
        }),
      ).rejects.toThrow(
        createSanyError([
          {
            location: `${location} of module M`,
            message: `Multiply-defined symbol '${name}': this definition or declaration conflicts \nwith the one at ${existing} of module M.`,
          },
        ]),
      );
    },
  );

  it.each([
    ["Op0 == lab:: 1 |- 2\nU == Op0!2!1", "line 3, col 6 to line 3, col 8", "Op0", 14],
    [
      "Op0 == {lab:: 1 |- 2}\nU == Op0!1!1",
      "line 3, col 10 to line 3, col 10",
      "argument selector 1",
      15,
    ],
  ])(
    "reports a selection through a failed label in %j at the selector before it",
    async (source, location, name, column) => {
      await expect(checkNames(source)).rejects.toThrow(
        createSanyError([
          {
            location: `line 2, col ${column + 2} to line 2, col ${column + 3} of module M`,
            message: "Could not find declaration or definition of symbol '|-'.",
          },
          {
            location: `line 2, col ${column} to line 2, col ${column + 5} of module M`,
            message: "Couldn't resolve infix operator symbol `|-'.",
          },
          {
            location: `${location} of module M`,
            message: `An unexpected null node specified by '${name}'.\nThis is probably due to a previous error.`,
          },
        ]),
      );
    },
  );

  it.each([
    ["F == LET G == 1 IN [TRUE]", "line 2, col 20 to line 2, col 20"],
    ["F(a) == a\nG == F([TRUE])", "line 3, col 8 to line 3, col 8"],
  ])("rejects a bracket without a subscript in %j", async (source, location) => {
    await expect(checkNames(source)).rejects.toThrow(
      createSanyError([
        { location: `${location} of module M`, message: "Unsupported expression type `['." },
      ]),
    );
  });

  it("passes an operator argument through an operator a LET instantiates", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Naturals\nASSUME LET I == INSTANCE Inner IN I!Op(LAMBDA a : a + 1) = 2\nVARIABLE x\nInit == x = 0\nNext == x' = x\n====",
      config: "INIT Init\nNEXT Next",
      loadModule: (name) =>
        name === "Inner" ? "---- MODULE Inner ----\nOp(F(_)) == F(1)\n====" : undefined,
    });
    expect(result.status).toBe("success");
  });

  it("checks the arguments of a function from EXTENDS or an instance without substitutions like SANY", async () => {
    const modules = new Map([
      ["Base", "---- MODULE Base ----\nf[n \\in {1}] == n\n===="],
      ["Param", "---- MODULE Param ----\nEXTENDS Base\nCONSTANT c\ng[n \\in {c}] == n\n===="],
    ]);
    await expect(
      check({
        source:
          "---- MODULE M ----\nEXTENDS Base\nI == INSTANCE Base\nJ(p) == INSTANCE Base\nK == INSTANCE Param WITH c <- 1\nA == f[1, 2] /\\ I!f[1, 2] /\\ J(0)!f[1, 2]\nB == K!f[1, 2] /\\ K!g[1, 2]\nC == LET L == INSTANCE Base IN L!f[1, 2]\nVARIABLE x\nInit == x = 0\nNext == x' = x\n====",
        config: "INIT Init\nNEXT Next",
        loadModule: (name) => modules.get(name),
      }),
    ).rejects.toMatchObject({
      sany: {
        errors: [
          ["line 6, col 6 to line 6, col 12", "f"],
          ["line 6, col 17 to line 6, col 25", "I!f"],
          ["line 6, col 30 to line 6, col 41", "J!f"],
          ["line 8, col 32 to line 8, col 40", "L!f"],
        ].map((error) => ({
          location: `${error[0]} of module M`,
          message: `Function '${error[1]}' is defined with 1 parameters, but is applied to 2 arguments.`,
        })),
        warnings: [],
      },
    });
  });

  it("locates the identifier of an unbounded CHOOSE at the CHOOSE", async () => {
    await expect(checkNames("F == CHOOSE v : CHOOSE v : TRUE")).rejects.toThrow(
      createSanyError([
        {
          location: "line 2, col 17 to line 2, col 22 of module M",
          message:
            "Multiply-defined symbol 'v': this definition or declaration conflicts \nwith the one at line 2, col 6 to line 2, col 11 of module M.",
        },
      ]),
    );
  });

  it("reads EXTENDS as the first field of a record, not as a module's EXTENDS", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Naturals\nASSUME [EXTENDS |-> 3, a |-> 1].a = 1\nVARIABLE v\nInit == v = 0\nNext == UNCHANGED v\n====",
      config: "INIT Init\nNEXT Next",
    });
    expect(result.status).toBe("success");
  });

  it("imports the name of an instance a module defines like SANY", async () => {
    const modules = new Map([
      ["Empty", "---- MODULE Empty ----\n===="],
      ["Inner", "---- MODULE Inner ----\nL == INSTANCE Empty\nP(a) == INSTANCE Empty\n===="],
    ]);
    await expect(
      check({
        source:
          "---- MODULE M ----\nEXTENDS Inner\nJ == INSTANCE Inner\nK(b) == INSTANCE Empty\nA == L\nB == J!L /\\ J!P /\\ J!P(1)\nC == J!L!1 /\\ K /\\ K(1, 2)\nD == LET N == INSTANCE Inner IN N!L\nP == 1\nVARIABLE x\nInit == x = 0\nNext == x' = x\n====",
        config: "INIT Init\nNEXT Next",
        loadModule: (name) => modules.get(name),
      }),
    ).rejects.toMatchObject({
      sany: {
        errors: [
          ["line 5, col 6 to line 5, col 6", "Operator name L is incomplete."],
          ["line 6, col 8 to line 6, col 8", "Operator name J!L is incomplete."],
          ["line 6, col 13 to line 6, col 15", "The operator J!P requires 1 arguments."],
          ["line 6, col 22 to line 6, col 22", "Operator name J!P is incomplete."],
          ["line 7, col 6 to line 7, col 8", "Unknown operator: `J!L'."],
          ["line 7, col 15 to line 7, col 15", "The operator K requires 1 arguments."],
          ["line 7, col 21 to line 7, col 26", "The operator K requires 1 arguments."],
          ["line 8, col 35 to line 8, col 35", "Operator name N!L is incomplete."],
          ["line 9, col 1 to line 9, col 6", "Operator P already defined or declared."],
          [
            "line 9, col 1 to line 9, col 6",
            "Multiply-defined symbol 'P': this definition or declaration conflicts \nwith the one at line 3, col 1 to line 3, col 22 of module Inner.",
          ],
        ].map((error) => ({ location: `${error[0]} of module M`, message: error[1] })),
      },
    });
  });

  it.each([
    [
      "X == Foo!3",
      "ASSUME TRUE PROVE TRUE",
      "line 3, col 10 to line 3, col 10",
      "Nonexistent operand specified by `argument selector 3'.",
    ],
    [
      "X == Foo",
      "ASSUME TRUE PROVE TRUE",
      "line 3, col 6 to line 3, col 8",
      "ASSUME/PROVE used where an expression is required.",
    ],
    [
      "X == Foo!1",
      "ASSUME NEW y PROVE y = y",
      "line 3, col 6 to line 3, col 10",
      "Selected a NEW declaration as an expression or operator.",
    ],
  ])(
    "rejects %j of an extended %j theorem like SANY",
    async (use, statement, location, message) => {
      await expect(
        check({
          source: `---- MODULE M ----\nEXTENDS Base\n${use}\nVARIABLE x\nInit == x = 0\nNext == x' = x\n====`,
          config: "INIT Init\nNEXT Next",
          loadModule: (name) =>
            name === "Base"
              ? `---- MODULE Base ----\nTHEOREM Foo == ${statement}\n====`
              : undefined,
        }),
      ).rejects.toMatchObject({
        sany: { errors: [{ location: `${location} of module M`, message }] },
      });
    },
  );

  it("names an operator of an extended module as it is spelled", async () => {
    const modules = new Map([
      ["Inner", "---- MODULE Inner ----\nCONSTANT Op(_)\n===="],
      [
        "Mid",
        "---- MODULE Mid ----\na ++ b == a\nG(a, b) == a\nH(x) == x\nK == INSTANCE Inner WITH Op <- G\nL == H(++)\n====",
      ],
    ]);
    await expect(
      check({
        source: "---- MODULE M ----\nEXTENDS Mid\nVARIABLE x\nInit == x = 0\nNext == x' = x\n====",
        config: "INIT Init\nNEXT Next",
        loadModule: (name) => modules.get(name),
      }),
    ).rejects.toMatchObject({
      sany: {
        errors: [
          {
            location: "line 5, col 32 to line 5, col 32 of module Mid",
            message: "Expected arity 1 but found operator of arity 2.",
          },
          {
            location: "In module --TLA+ BUILTINS--",
            message: "An operator must be substituted for symbol 'Op', and it must have arity 1.",
          },
          {
            location: "line 6, col 8 to line 6, col 9 of module Mid",
            message: "The operator ++ requires 2 arguments.",
          },
        ],
      },
    });
  });

  it.each([
    [
      "a definition defined twice",
      "B == 1\nB == 2",
      [
        {
          location: "line 3, col 1 to line 3, col 6 of module M",
          message: "Operator B already defined or declared.",
        },
      ],
      [
        {
          location: "line 3, col 1 to line 3, col 6 of module M",
          message:
            "Multiple declarations or definitions for symbol B.  \nThis duplicates the one at line 2, col 1 to line 2, col 6 of module M.",
        },
      ],
    ],
    [
      "a definition of a declared constant",
      "CONSTANT B\nB == 1",
      [
        {
          location: "line 3, col 1 to line 3, col 6 of module M",
          message: "Operator B already defined or declared.",
        },
        {
          location: "line 3, col 1 to line 3, col 6 of module M",
          message:
            "Multiply-defined symbol 'B': this definition or declaration conflicts \nwith the one at line 2, col 10 to line 2, col 10 of module M.",
        },
      ],
      [],
    ],
    [
      "a definition of a declared constant or an imported operator, and refers to the first",
      "EXTENDS Naturals\nCONSTANT c\nc(a) == 1\nNat(a) == 2\nA == c\nB == Nat\nC == LET D == c IN D",
      [
        {
          location: "line 4, col 1 to line 4, col 9 of module M",
          message: "Operator c already defined or declared.",
        },
        {
          location: "line 4, col 1 to line 4, col 9 of module M",
          message:
            "Multiply-defined symbol 'c': this definition or declaration conflicts \nwith the one at line 3, col 10 to line 3, col 10 of module M.",
        },
        {
          location: "line 5, col 1 to line 5, col 11 of module M",
          message: "Operator Nat already defined or declared.",
        },
        {
          location: "line 5, col 1 to line 5, col 11 of module M",
          message:
            "Multiply-defined symbol 'Nat': this definition or declaration conflicts \nwith the one at line 14, col 1 to line 14, col 16 of module Naturals.",
        },
      ],
      [],
    ],
    [
      "a constant declared after a definition",
      "B == 1\nCONSTANT B",
      [
        {
          location: "line 3, col 10 to line 3, col 10 of module M",
          message:
            "Multiply-defined symbol 'B': this definition or declaration conflicts \nwith the one at line 2, col 1 to line 2, col 6 of module M.",
        },
      ],
      [],
    ],
    [
      "a constant and a variable with one name",
      "CONSTANT y\nVARIABLE y",
      [
        {
          location: "line 3, col 10 to line 3, col 10 of module M",
          message:
            "Multiply-defined symbol 'y': this definition or declaration conflicts \nwith the one at line 2, col 10 to line 2, col 10 of module M.",
        },
      ],
      [],
    ],
    [
      "a constant and a variable named after imported operators, and refers to the operators",
      "EXTENDS Sequences\nVARIABLE Seq\nCONSTANT Len\nA == Seq(1, 2)\nB == Len",
      [
        {
          location: "line 3, col 10 to line 3, col 12 of module M",
          message:
            "Multiply-defined symbol 'Seq': this definition or declaration conflicts \nwith the one at line 20, col 1 to line 20, col 41 of module Sequences.",
        },
        {
          location: "line 4, col 10 to line 4, col 12 of module M",
          message:
            "Multiply-defined symbol 'Len': this definition or declaration conflicts \nwith the one at line 25, col 1 to line 25, col 44 of module Sequences.",
        },
        {
          location: "line 5, col 9 to line 5, col 14 of module M",
          message: "The operator Seq requires 1 arguments.",
        },
        {
          location: "line 6, col 6 to line 6, col 8 of module M",
          message: "The operator Len requires 1 arguments.",
        },
      ],
      [],
    ],
    [
      "a variable named after a constant operator, and refers to the constant",
      "CONSTANT G(_)\nVARIABLE G\nA == G",
      [
        {
          location: "line 3, col 10 to line 3, col 10 of module M",
          message:
            "Multiply-defined symbol 'G': this definition or declaration conflicts \nwith the one at line 2, col 10 to line 2, col 13 of module M.",
        },
        {
          location: "line 4, col 6 to line 4, col 6 of module M",
          message: "The operator G requires 1 arguments.",
        },
      ],
      [],
    ],
    [
      "a constant named after an operator an instance imports, and refers to the operator",
      "---- MODULE Inner ----\nF(a) == a\n====\nINSTANCE Inner\nCONSTANT F\nA == F",
      [
        {
          location: "line 6, col 10 to line 6, col 10 of module M",
          message:
            "Multiply-defined symbol 'F': this definition or declaration conflicts \nwith the one at line 3, col 1 to line 3, col 9 of module M.",
        },
        {
          location: "line 7, col 6 to line 7, col 6 of module M",
          message: "The operator F requires 1 arguments.",
        },
      ],
      [],
    ],
    [
      "a variable named after a definition, and an inner module that refers to the definition",
      "Op(a) == a\nVARIABLE Op\n---- MODULE Inner ----\nA == Op\n====",
      [
        {
          location: "line 3, col 10 to line 3, col 11 of module M",
          message:
            "Multiply-defined symbol 'Op': this definition or declaration conflicts \nwith the one at line 2, col 1 to line 2, col 10 of module M.",
        },
        {
          location: "line 5, col 6 to line 5, col 7 of module M",
          message: "The operator Op requires 1 arguments.",
        },
      ],
      [],
    ],
    [
      "an instance of operators already declared and defined, and an inner module that refers to the first ones",
      "CONSTANT Seq\nLen == 1\nINSTANCE Sequences\n---- MODULE Inner ----\nA == <<Seq, Len>>\n====",
      [
        {
          location: "line 20, col 1 to line 20, col 41 of module Sequences",
          message:
            "Multiply-defined symbol 'Seq': this definition or declaration conflicts \nwith the one at line 2, col 10 to line 2, col 12 of module M.",
        },
        {
          location: "line 25, col 1 to line 25, col 44 of module Sequences",
          message:
            "Multiply-defined symbol 'Len': this definition or declaration conflicts \nwith the one at line 3, col 1 to line 3, col 8 of module M.",
        },
      ],
      [],
    ],
    [
      "an operator parameter named after a definition",
      "B == 1\nF(B) == B",
      [
        {
          location: "line 3, col 3 to line 3, col 3 of module M",
          message:
            "Multiply-defined symbol 'B': this definition or declaration conflicts \nwith the one at line 2, col 1 to line 2, col 6 of module M.",
        },
      ],
      [],
    ],
    [
      "a LET definition named after a definition",
      "B == 1\nF == LET B == 2 IN B",
      [
        {
          location: "line 3, col 10 to line 3, col 15 of module M",
          message: "Operator B already defined or declared.",
        },
      ],
      [
        {
          location: "line 3, col 10 to line 3, col 15 of module M",
          message:
            "Multiple declarations or definitions for symbol B.  \nThis duplicates the one at line 2, col 1 to line 2, col 6 of module M.",
        },
      ],
    ],
    [
      "a bound variable named after a variable",
      "VARIABLE y\nF == \\E y \\in {1} : TRUE",
      [
        {
          location: "line 3, col 9 to line 3, col 9 of module M",
          message:
            "Multiply-defined symbol 'y': this definition or declaration conflicts \nwith the one at line 2, col 10 to line 2, col 10 of module M.",
        },
      ],
      [],
    ],
    [
      "nested bound variables with one name",
      "F == \\E y \\in {1} : \\E y \\in {2} : TRUE",
      [
        {
          location: "line 2, col 24 to line 2, col 24 of module M",
          message:
            "Multiply-defined symbol 'y': this definition or declaration conflicts \nwith the one at line 2, col 9 to line 2, col 9 of module M.",
        },
      ],
      [],
    ],
    [
      "an operator of an extended module",
      "EXTENDS Naturals\na + b == a",
      [
        {
          location: "line 3, col 1 to line 3, col 10 of module M",
          message: "Operator + already defined or declared.",
        },
      ],
      [
        {
          location: "line 3, col 1 to line 3, col 10 of module M",
          message:
            "Multiple declarations or definitions for symbol +.  \nThis duplicates the one at line 15, col 1 to line 15, col 19 of module Naturals.",
        },
      ],
    ],
    [
      "an operator of TLC below its comment on TLCGet",
      "EXTENDS TLC\na :> b == a",
      [
        {
          location: "line 3, col 1 to line 3, col 11 of module M",
          message: "Operator :> already defined or declared.",
        },
      ],
      [
        {
          location: "line 3, col 1 to line 3, col 11 of module M",
          message:
            "Multiple declarations or definitions for symbol :>.  \nThis duplicates the one at line 83, col 1 to line 83, col 27 of module TLC.",
        },
      ],
    ],
    [
      "a built-in operator",
      "BOOLEAN == 1",
      [
        {
          location: "line 2, col 1 to line 2, col 12 of module M",
          message: "Operator BOOLEAN already defined or declared.",
        },
        {
          location: "line 2, col 1 to line 2, col 12 of module M",
          message: "Symbol BOOLEAN is a built-in operator, and cannot be redefined.",
        },
      ],
      [],
    ],
    [
      "a constant named after a built-in operator",
      "CONSTANT BOOLEAN",
      [
        {
          location: "line 2, col 10 to line 2, col 16 of module M",
          message: "Symbol BOOLEAN is a built-in operator, and cannot be redefined.",
        },
      ],
      [],
    ],
    [
      "a variable named after a built-in operator",
      "VARIABLE TRUE",
      [
        {
          location: "line 2, col 10 to line 2, col 13 of module M",
          message: "Symbol TRUE is a built-in operator, and cannot be redefined.",
        },
      ],
      [],
    ],
    [
      "a constant named after an operator of an extended module",
      "EXTENDS Naturals\nCONSTANT Nat",
      [
        {
          location: "line 3, col 10 to line 3, col 12 of module M",
          message:
            "Multiply-defined symbol 'Nat': this definition or declaration conflicts \nwith the one at line 14, col 1 to line 14, col 16 of module Naturals.",
        },
      ],
      [],
    ],
    [
      "a nested module constant named after an enclosing variable",
      "VARIABLE y\n---- MODULE Inner ----\nCONSTANT y\n====",
      [
        {
          location: "line 4, col 10 to line 4, col 10 of module M",
          message:
            "Multiply-defined symbol 'y': this definition or declaration conflicts \nwith the one at line 2, col 10 to line 2, col 10 of module M.",
        },
      ],
      [],
    ],
    [
      "a definition after an instance that imports it",
      "INSTANCE Naturals\nNat == 1",
      [
        {
          location: "line 3, col 1 to line 3, col 8 of module M",
          message: "Operator Nat already defined or declared.",
        },
      ],
      [
        {
          location: "line 3, col 1 to line 3, col 8 of module M",
          message:
            "Multiple declarations or definitions for symbol Nat.  \nThis duplicates the one at line 14, col 1 to line 14, col 16 of module Naturals.",
        },
      ],
    ],
    [
      "a named instance and a definition with one name",
      "I == 1\nI == INSTANCE Naturals",
      [
        {
          location: "line 3, col 1 to line 3, col 22 of module M",
          message:
            "Multiply-defined symbol 'I': this definition or declaration conflicts \nwith the one at line 2, col 1 to line 2, col 6 of module M.",
        },
      ],
      [],
    ],
    [
      "duplicate operator parameters",
      "F(a, a) == a",
      [
        {
          location: "line 2, col 6 to line 2, col 6 of module M",
          message:
            "Multiply-defined symbol 'a': this definition or declaration conflicts \nwith the one at line 2, col 3 to line 2, col 3 of module M.",
        },
      ],
      [],
    ],
    [
      "a LAMBDA parameter named after a definition",
      "B == 1\nG(Op(_)) == Op(1)\nF == G(LAMBDA B : B)",
      [
        {
          location: "line 4, col 15 to line 4, col 15 of module M",
          message:
            "Multiply-defined symbol 'B': this definition or declaration conflicts \nwith the one at line 2, col 1 to line 2, col 6 of module M.",
        },
      ],
      [],
    ],
    [
      "a function bound named after a definition",
      "y == 1\nf[y \\in {1}] == y",
      [
        {
          location: "line 3, col 3 to line 3, col 3 of module M",
          message:
            "Multiply-defined symbol 'y': this definition or declaration conflicts \nwith the one at line 2, col 1 to line 2, col 6 of module M.",
        },
      ],
      [],
    ],
    [
      "duplicate names in a tuple pattern",
      "F == \\E <<a, a>> \\in {<<1, 2>>} : TRUE",
      [
        {
          location: "line 2, col 14 to line 2, col 14 of module M",
          message:
            "Multiply-defined symbol 'a': this definition or declaration conflicts \nwith the one at line 2, col 11 to line 2, col 11 of module M.",
        },
      ],
      [],
    ],
    [
      "a LET definition named after an enclosing one",
      "F == LET A == 1 IN LET A == 2 IN A",
      [
        {
          location: "line 2, col 24 to line 2, col 29 of module M",
          message: "Operator A already defined or declared.",
        },
      ],
      [
        {
          location: "line 2, col 24 to line 2, col 29 of module M",
          message:
            "Multiple declarations or definitions for symbol A.  \nThis duplicates the one at line 2, col 10 to line 2, col 15 of module M.",
        },
      ],
    ],
    [
      "a LOCAL definition of an extended operator",
      "EXTENDS FiniteSets\nLOCAL Cardinality(S) == 0",
      [
        {
          location: "line 3, col 1 to line 3, col 25 of module M",
          message: "Operator Cardinality already defined or declared.",
        },
      ],
      [
        {
          location: "line 3, col 1 to line 3, col 25 of module M",
          message:
            "Multiple declarations or definitions for symbol Cardinality.  \nThis duplicates the one at line 21, col 1 to line 27, col 11 of module FiniteSets.",
        },
      ],
    ],
    [
      "a nested module definition named after an outer one",
      "B == 1\n---- MODULE Inner ----\nB == 2\n====\nI == INSTANCE Inner",
      [
        {
          location: "line 4, col 1 to line 4, col 6 of module M",
          message: "Operator B already defined or declared.",
        },
      ],
      [
        {
          location: "line 4, col 1 to line 4, col 6 of module M",
          message:
            "Multiple declarations or definitions for symbol B.  \nThis duplicates the one at line 2, col 1 to line 2, col 6 of module M.",
        },
      ],
    ],
    [
      "a definition of another arity",
      "B == 1\nB(a) == a",
      [
        {
          location: "line 3, col 1 to line 3, col 9 of module M",
          message: "Operator B already defined or declared.",
        },
        {
          location: "line 3, col 1 to line 3, col 9 of module M",
          message:
            "Multiply-defined symbol 'B': this definition or declaration conflicts \nwith the one at line 2, col 1 to line 2, col 6 of module M.",
        },
      ],
      [],
    ],
    [
      "a function defined twice",
      "f[n \\in {1}] == n\nf[n \\in {1}] == n",
      [
        {
          location: "line 3, col 1 to line 3, col 17 of module M",
          message: "Function name `f' already defined or declared.",
        },
      ],
      [],
    ],
    [
      "a function named after a constant, whose body uses its bound name",
      "CONSTANT F\nF[n \\in {1}] == n",
      [
        {
          location: "line 3, col 1 to line 3, col 17 of module M",
          message: "Function name `F' already defined or declared.",
        },
        {
          location: "line 3, col 17 to line 3, col 17 of module M",
          message: "Unknown operator: `n'.",
        },
      ],
      [],
    ],
    [
      "a function named after a definition, whose body applies the definition",
      "F(a) == a\nF[n \\in {1}] == F(n)",
      [
        {
          location: "line 3, col 1 to line 3, col 20 of module M",
          message: "Function name `F' already defined or declared.",
        },
      ],
      [],
    ],
    [
      "a LET function named after an operator parameter, whose body uses its bound name",
      "A(F) == LET F[n \\in {1}] == n IN TRUE",
      [
        {
          location: "line 2, col 13 to line 2, col 29 of module M",
          message: "Function name `F' already defined or declared.",
        },
        {
          location: "line 2, col 29 to line 2, col 29 of module M",
          message: "Unknown operator: `n'.",
        },
      ],
      [],
    ],
    [
      "a substitution in an instance of a standard module",
      "I == INSTANCE Naturals WITH X <- 1, Y <- 2",
      [
        {
          location: "line 2, col 29 to line 2, col 29 of module M",
          message:
            "Identifier 'X' is not a legal target of a substitution. \nA legal target must be a declared CONSTANT or VARIABLE in the module being instantiated. \n(Also, check for warnings about multiple declarations of this same identifier.)",
        },
        {
          location: "line 2, col 37 to line 2, col 37 of module M",
          message:
            "Identifier 'Y' is not a legal target of a substitution. \nA legal target must be a declared CONSTANT or VARIABLE in the module being instantiated. \n(Also, check for warnings about multiple declarations of this same identifier.)",
        },
      ],
      [],
    ],
    [
      "an instance parameter named after a constant, before the instance's substitutions",
      "CONSTANT k\n---- MODULE Inner ----\nCONSTANT c\n====\nG(k) == INSTANCE Inner WITH d <- 1",
      [
        {
          location: "line 6, col 3 to line 6, col 3 of module M",
          message:
            "Multiply-defined symbol 'k': this definition or declaration conflicts \nwith the one at line 2, col 10 to line 2, col 10 of module M.",
        },
        {
          location: "line 6, col 29 to line 6, col 29 of module M",
          message:
            "Identifier 'd' is not a legal target of a substitution. \nA legal target must be a declared CONSTANT or VARIABLE in the module being instantiated. \n(Also, check for warnings about multiple declarations of this same identifier.)",
        },
        {
          location: "line 6, col 1 to line 6, col 34 of module M",
          message:
            "Substitution missing for symbol c declared at line 4, col 10 to line 4, col 10 of module M \nand instantiated in module M.",
        },
      ],
      [],
    ],
    [
      "declarations after a RECURSIVE declaration whose name is taken, which a definition doesn't close",
      "VARIABLE F\nRECURSIVE F(_)\nF(a) == a\nCONSTANT c",
      [
        {
          location: "line 3, col 11 to line 3, col 14 of module M",
          message:
            "Multiply-defined symbol 'F': this definition or declaration conflicts \nwith the one at line 2, col 10 to line 2, col 10 of module M.",
        },
        {
          location: "line 4, col 1 to line 4, col 9 of module M",
          message: "Operator F already defined or declared.",
        },
        {
          location: "line 4, col 1 to line 4, col 9 of module M",
          message:
            "Multiply-defined symbol 'F': this definition or declaration conflicts \nwith the one at line 2, col 10 to line 2, col 10 of module M.",
        },
        {
          location: "line 5, col 1 to line 5, col 10 of module M",
          message: "A declaration may not appear within a recursive definition section.",
        },
        {
          location: "line 6, col 1 to line 6, col 10 of module M",
          message: "A VARIABLE declaration may not appear within a recursive definition section.",
        },
        {
          location: "line 3, col 11 to line 3, col 14 of module M",
          message: "Symbol F declared in RECURSIVE statement but not defined.",
        },
      ],
      [],
    ],
    [
      "a LET instance parameter named after a constant, before the instance's substitutions",
      "CONSTANT k\n---- MODULE Inner ----\nCONSTANT c\n====\nI == INSTANCE Inner WITH c <- 1\nA == LET G(k) == INSTANCE Inner WITH d <- 1 IN 1",
      [
        {
          location: "line 7, col 12 to line 7, col 12 of module M",
          message:
            "Multiply-defined symbol 'k': this definition or declaration conflicts \nwith the one at line 2, col 10 to line 2, col 10 of module M.",
        },
        {
          location: "line 7, col 38 to line 7, col 38 of module M",
          message:
            "Identifier 'd' is not a legal target of a substitution. \nA legal target must be a declared CONSTANT or VARIABLE in the module being instantiated. \n(Also, check for warnings about multiple declarations of this same identifier.)",
        },
        {
          location: "line 7, col 10 to line 7, col 43 of module M",
          message:
            "Substitution missing for symbol c declared at line 4, col 10 to line 4, col 10 of module M \nand instantiated in module M.",
        },
      ],
      [],
    ],
    [
      "an operator named after a function",
      "f[n \\in {1}] == n\nf == 1",
      [
        {
          location: "line 3, col 1 to line 3, col 6 of module M",
          message: "Operator f already defined or declared.",
        },
      ],
      [
        {
          location: "line 3, col 1 to line 3, col 6 of module M",
          message:
            "Multiple declarations or definitions for symbol f.  \nThis duplicates the one at line 2, col 1 to line 2, col 17 of module M.",
        },
      ],
    ],
    [
      "a parameter named after a built-in operator",
      "F(TRUE) == 1",
      [
        {
          location: "line 2, col 3 to line 2, col 6 of module M",
          message: "Symbol TRUE is a built-in operator, and cannot be redefined.",
        },
      ],
      [],
    ],
    [
      "a recursive operator defined twice",
      "RECURSIVE F(_)\nF(n) == n\nF(n) == n\nG == 1",
      [
        {
          location: "line 4, col 1 to line 4, col 9 of module M",
          message: "Operator F already defined or declared.",
        },
      ],
      [
        {
          location: "line 4, col 1 to line 4, col 9 of module M",
          message:
            "Multiple declarations or definitions for symbol F.  \nThis duplicates the one at line 3, col 1 to line 3, col 9 of module M.",
        },
      ],
    ],
    [
      "a theorem named after a definition",
      "B == 1\nTHEOREM B == TRUE",
      [
        {
          location: "line 3, col 1 to line 3, col 17 of module M",
          message:
            "Multiply-defined symbol 'B': this definition or declaration conflicts \nwith the one at line 2, col 1 to line 2, col 6 of module M.",
        },
      ],
      [],
    ],
    [
      "a definition named after a theorem",
      "THEOREM B == TRUE\nB == 1",
      [
        {
          location: "line 3, col 1 to line 3, col 6 of module M",
          message: "Operator B already defined or declared.",
        },
        {
          location: "line 3, col 1 to line 3, col 6 of module M",
          message:
            "Multiply-defined symbol 'B': this definition or declaration conflicts \nwith the one at line 2, col 1 to line 2, col 17 of module M.",
        },
      ],
      [],
    ],
    [
      "a NEW symbol named after a definition",
      "B == 1\nTHEOREM ASSUME NEW B PROVE TRUE",
      [
        {
          location: "line 3, col 20 to line 3, col 20 of module M",
          message:
            "Multiply-defined symbol 'B': this definition or declaration conflicts \nwith the one at line 2, col 1 to line 2, col 6 of module M.",
        },
      ],
      [],
    ],
    [
      "a module defined twice",
      "---- MODULE Inner ----\n====\n---- MODULE Inner ----\n====",
      [
        {
          location: "line 4, col 1 to line 5, col 4 of module M",
          message:
            "Multiply-defined module 'Inner': this definition or declaration conflicts \nwith the one at line 2, col 1 to line 3, col 4 of module M.",
        },
      ],
      [],
    ],
    [
      "duplicate instance parameters",
      "---- MODULE Inner ----\nCONSTANT c\n====\nI(c, c) == INSTANCE Inner",
      [
        {
          location: "line 5, col 6 to line 5, col 6 of module M",
          message:
            "Multiply-defined symbol 'c': this definition or declaration conflicts \nwith the one at line 5, col 3 to line 5, col 3 of module M.",
        },
      ],
      [],
    ],
    [
      "a definition and a declaration of two extended modules",
      "---- MODULE A ----\nFoo == 1\nBaz == 1\n====\n---- MODULE B ----\nFoo(a) == 2\nCONSTANT Baz\n====\n---- MODULE C ----\nEXTENDS A, B\n====",
      [
        {
          location: "line 8, col 10 to line 8, col 12 of module M",
          message:
            "The declaration of 'Baz' conflicts with \nits definition at line 4, col 1 to line 4, col 8 of module M.",
        },
      ],
      [
        {
          location: "line 7, col 1 to line 7, col 11 of module M",
          message:
            "Warning: the definition of 'Foo' conflicts with \nits definition at line 3, col 1 to line 3, col 8 of module M.",
        },
      ],
    ],
    [
      "errors in instance substitutions between definitions",
      "---- MODULE Inner ----\nCONSTANT a, b\n====\nFoo == U\nI == INSTANCE Inner WITH a <- A, b <- B\nBar == V",
      [
        {
          location: "line 5, col 8 to line 5, col 8 of module M",
          message: "Unknown operator: `U'.",
        },
        {
          location: "line 6, col 31 to line 6, col 31 of module M",
          message: "Unknown operator: `A'.",
        },
        {
          location: "line 6, col 39 to line 6, col 39 of module M",
          message: "Unknown operator: `B'.",
        },
        {
          location: "line 7, col 8 to line 7, col 8 of module M",
          message: "Unknown operator: `V'.",
        },
      ],
      [],
    ],
    [
      "illegal, repeated, and missing substitutions",
      "---- MODULE Inner ----\nCONSTANT a, b, c\n====\nFoo == U\nI == INSTANCE Inner WITH a <- A, d <- 1, c <- 2, c <- C\nLOCAL INSTANCE Inner WITH a <- 1, c <- 2\nBar == V",
      [
        {
          location: "line 5, col 8 to line 5, col 8 of module M",
          message: "Unknown operator: `U'.",
        },
        {
          location: "line 6, col 31 to line 6, col 31 of module M",
          message: "Unknown operator: `A'.",
        },
        {
          location: "line 6, col 34 to line 6, col 34 of module M",
          message:
            "Identifier 'd' is not a legal target of a substitution. \nA legal target must be a declared CONSTANT or VARIABLE in the module being instantiated. \n(Also, check for warnings about multiple declarations of this same identifier.)",
        },
        {
          location: "line 6, col 55 to line 6, col 55 of module M",
          message: "Unknown operator: `C'.",
        },
        {
          location: "line 6, col 55 to line 6, col 55 of module M",
          message: "Multiple substitutions for symbol 'c' in substitution.",
        },
        {
          location: "line 6, col 1 to line 6, col 55 of module M",
          message:
            "Substitution missing for symbol b declared at line 3, col 13 to line 3, col 13 of module M \nand instantiated in module M.",
        },
        {
          location: "line 7, col 1 to line 7, col 40 of module M",
          message:
            "Substitution missing for symbol b declared at line 3, col 13 to line 3, col 13 of module M \nand instantiated in module M.",
        },
        {
          location: "line 8, col 8 to line 8, col 8 of module M",
          message: "Unknown operator: `V'.",
        },
      ],
      [],
    ],
    [
      "substitutions of an INSTANCE in a LET or a proof",
      "---- MODULE Inner ----\nCONSTANT a, b\nB == a\n====\nI == INSTANCE Inner WITH a <- 1, b <- 2\nF == LET J == INSTANCE Inner WITH a <- A, c <- 1, a <- 2 IN J!B /\\ U\nTHEOREM TRUE\n<1> DEFINE K == INSTANCE Inner WITH b <- lab :: 1\n<1> INSTANCE Inner WITH a <- 1, d <- 2\n<1>1. B = V /\\ K!B = 1\n<1> INSTANCE Inner WITH a <- 1, b <- 2\n<1> QED",
      [
        {
          location: "line 7, col 40 to line 7, col 40 of module M",
          message: "Unknown operator: `A'.",
        },
        {
          location: "line 7, col 43 to line 7, col 43 of module M",
          message:
            "Identifier 'c' is not a legal target of a substitution. \nA legal target must be a declared CONSTANT or VARIABLE in the module being instantiated. \n(Also, check for warnings about multiple declarations of this same identifier.)",
        },
        {
          location: "line 7, col 56 to line 7, col 56 of module M",
          message: "Multiple substitutions for symbol 'a' in substitution.",
        },
        {
          location: "line 7, col 10 to line 7, col 56 of module M",
          message:
            "Substitution missing for symbol b declared at line 3, col 13 to line 3, col 13 of module M \nand instantiated in module M.",
        },
        {
          location: "line 7, col 68 to line 7, col 68 of module M",
          message: "Unknown operator: `U'.",
        },
        {
          location: "line 9, col 42 to line 9, col 49 of module M",
          message: "Label not in definition or proof step.",
        },
        {
          location: "line 9, col 12 to line 9, col 49 of module M",
          message:
            "Substitution missing for symbol a declared at line 3, col 10 to line 3, col 10 of module M \nand instantiated in module M.",
        },
        {
          location: "line 10, col 33 to line 10, col 33 of module M",
          message:
            "Identifier 'd' is not a legal target of a substitution. \nA legal target must be a declared CONSTANT or VARIABLE in the module being instantiated. \n(Also, check for warnings about multiple declarations of this same identifier.)",
        },
        {
          location: "line 10, col 5 to line 10, col 38 of module M",
          message:
            "Substitution missing for symbol b declared at line 3, col 13 to line 3, col 13 of module M \nand instantiated in module M.",
        },
        {
          location: "line 11, col 11 to line 11, col 11 of module M",
          message: "Unknown operator: `V'.",
        },
      ],
      [
        {
          location: "line 12, col 5 to line 12, col 38 of module M",
          message:
            "Multiple declarations or definitions for symbol B.  \nThis duplicates the one at line 10, col 5 to line 10, col 38 of module M.",
        },
      ],
    ],
    [
      "errors in modules nested in nested modules",
      "Foo == U\n---- MODULE Middle ----\nA == V\n---- MODULE Inner ----\nRECURSIVE R(_)\nB == W\n====\nC == X\n====\nBar == Y",
      [
        {
          location: "line 2, col 8 to line 2, col 8 of module M",
          message: "Unknown operator: `U'.",
        },
        {
          location: "line 4, col 6 to line 4, col 6 of module M",
          message: "Unknown operator: `V'.",
        },
        {
          location: "line 7, col 6 to line 7, col 6 of module M",
          message: "Unknown operator: `W'.",
        },
        {
          location: "line 6, col 11 to line 6, col 14 of module M",
          message: "Symbol R declared in RECURSIVE statement but not defined.",
        },
        {
          location: "line 9, col 6 to line 9, col 6 of module M",
          message: "Unknown operator: `X'.",
        },
        {
          location: "line 11, col 8 to line 11, col 8 of module M",
          message: "Unknown operator: `Y'.",
        },
      ],
      [],
    ],
    [
      "an error in a nested module before a module defined twice",
      "Foo == 1\n---- MODULE Inner ----\nCONSTANT Foo\nB == 1\n====\n---- MODULE Inner ----\n====\nB == 2\nH == U",
      [
        {
          location: "line 4, col 10 to line 4, col 12 of module M",
          message:
            "Multiply-defined symbol 'Foo': this definition or declaration conflicts \nwith the one at line 2, col 1 to line 2, col 8 of module M.",
        },
        {
          location: "line 7, col 1 to line 8, col 4 of module M",
          message:
            "Multiply-defined module 'Inner': this definition or declaration conflicts \nwith the one at line 3, col 1 to line 6, col 4 of module M.",
        },
        {
          location: "line 10, col 6 to line 10, col 6 of module M",
          message: "Unknown operator: `U'.",
        },
      ],
      [],
    ],
    [
      "warnings in nested modules between the enclosing module's",
      "EXTENDS Naturals\nCONSTANT c\nCONSTANT c\n---- MODULE Inner ----\nEXTENDS Naturals\nPlus(a, b) == a + b\nPlus(a, b) == a - b\n====\n---- MODULE A1 ----\nFoo == 1\n====\n---- MODULE A2 ----\nFoo == 2\n====\n---- MODULE Both ----\nEXTENDS A1, A2\n====\nCONSTANT d\nCONSTANT d\nBar == U",
      [
        {
          location: "line 8, col 1 to line 8, col 19 of module M",
          message: "Operator Plus already defined or declared.",
        },
        {
          location: "line 21, col 8 to line 21, col 8 of module M",
          message: "Unknown operator: `U'.",
        },
      ],
      [
        {
          location: "line 4, col 10 to line 4, col 10 of module M",
          message:
            "Multiple declarations or definitions for symbol c.  \nThis duplicates the one at line 3, col 10 to line 3, col 10 of module M.",
        },
        {
          location: "line 8, col 1 to line 8, col 19 of module M",
          message:
            "Multiple declarations or definitions for symbol Plus.  \nThis duplicates the one at line 7, col 1 to line 7, col 19 of module M.",
        },
        {
          location: "line 14, col 1 to line 14, col 8 of module M",
          message:
            "Warning: the definition of 'Foo' conflicts with \nits definition at line 11, col 1 to line 11, col 8 of module M.",
        },
        {
          location: "line 20, col 10 to line 20, col 10 of module M",
          message:
            "Multiple declarations or definitions for symbol d.  \nThis duplicates the one at line 19, col 10 to line 19, col 10 of module M.",
        },
      ],
    ],
    [
      "a nested module's declaration of a name the enclosing module declares twice",
      "CONSTANT c\nCONSTANT c\n---- MODULE Inner ----\nCONSTANT c\n====\nBar == U",
      [
        {
          location: "line 7, col 8 to line 7, col 8 of module M",
          message: "Unknown operator: `U'.",
        },
      ],
      [3, 5].map((line) => ({
        location: `line ${line}, col 10 to line ${line}, col 10 of module M`,
        message:
          "Multiple declarations or definitions for symbol c.  \nThis duplicates the one at line 2, col 10 to line 2, col 10 of module M.",
      })),
    ],
    [
      "a semantic error after a nested module with a level error",
      "---- MODULE Inner ----\nVARIABLE y\nB == ENABLED (y' = y)\nC == []B\nD == C'\n====\nE == U",
      [
        {
          location: "line 8, col 6 to line 8, col 6 of module M",
          message: "Unknown operator: `U'.",
        },
      ],
      [],
    ],
    [
      "substitutions that are no operator of the arity a CONSTANT takes",
      "---- MODULE Inner ----\nCONSTANT Op(_)\n====\n---- MODULE Pair ----\nCONSTANT c, Op(_)\n====\nc(a) == 1\nG(a, b) == a\nOp(a, b) == a\nI == INSTANCE Pair WITH c <- 1, Op <- zz\nJ == INSTANCE Inner WITH Op <- LAMBDA a, b : a\nK == INSTANCE Inner WITH Op <- G\nL == INSTANCE Inner WITH Op <- +\nN == INSTANCE Inner WITH Op <- G(1)\nP == INSTANCE Inner",
      [
        {
          location: "line 11, col 1 to line 11, col 40 of module M",
          message:
            "Wrong number of arguments (0) given to operator 'c', \nwhich requires 1 arguments.",
        },
        {
          location: "line 11, col 39 to line 11, col 40 of module M",
          message: "Unknown operator: `zz'.",
        },
        {
          location: "In module --TLA+ BUILTINS--",
          message: "An operator must be substituted for symbol 'Op', and it must have arity 1.",
        },
        {
          location: "line 12, col 32 to line 12, col 46 of module M",
          message: "An operator must be substituted for symbol 'Op', and it must have arity 1.",
        },
        {
          location: "line 13, col 32 to line 13, col 32 of module M",
          message: "Expected arity 1 but found operator of arity 2.",
        },
        {
          location: "line 14, col 32 to line 14, col 32 of module M",
          message: "Could not find declaration or definition of symbol '+'.",
        },
        {
          location: "line 15, col 32 to line 15, col 35 of module M",
          message:
            "Arity 1 operator (not an expression) is expected \nto substitute for CONSTANT 'Op'.",
        },
        {
          location: "line 16, col 1 to line 16, col 19 of module M",
          message: "An operator must be substituted for symbol 'Op', and it must have arity 1.",
        },
      ],
      [],
    ],
    [
      "selections substituted for a CONSTANT operator",
      "---- MODULE Inner ----\nCONSTANT F(_)\n====\nCONSTANT c\nW == {c, 2}\nU(a, b) == {a, b}\nL == lab :: {1}\nI == INSTANCE Inner WITH F <- W!1\nJ == INSTANCE Inner WITH F <- U!1\nK == INSTANCE Inner WITH F <- W!3\nN == INSTANCE Inner WITH F <- L!lab",
      [
        ["line 9, col 31 to line 9, col 33", "Expected arity 1 but found operator of arity 0."],
        [
          "In module --TLA+ BUILTINS--",
          "An operator must be substituted for symbol 'F', and it must have arity 1.",
        ],
        ["line 10, col 31 to line 10, col 33", "Expected arity 1 but found operator of arity 2."],
        [
          "line 11, col 33 to line 11, col 33",
          "Nonexistent operand specified by `argument selector 3'.",
        ],
        ["line 12, col 31 to line 12, col 35", "Expected arity 1 but found operator of arity 0."],
      ].map((error) => ({
        location: error[0].startsWith("In") ? error[0] : `${error[0]} of module M`,
        message: error[1],
      })),
      [],
    ],
    [
      "an instance parameter named like an operator, which a CONSTANT then takes",
      "---- MODULE C ----\nCONSTANT S\n====\nS(a) == a\ny(S) == INSTANCE C\nz(S) == INSTANCE C WITH S <- 1",
      [6, 7].flatMap((line) => [
        {
          location: `line ${line}, col 3 to line ${line}, col 3 of module M`,
          message:
            "Multiply-defined symbol 'S': this definition or declaration conflicts \nwith the one at line 5, col 1 to line 5, col 9 of module M.",
        },
        {
          location: `line ${line}, col 1 to line ${line}, col ${line === 6 ? 18 : 30} of module M`,
          message:
            "Wrong number of arguments (0) given to operator 'S', \nwhich requires 1 arguments.",
        },
      ]),
      [],
    ],
    [
      "selectors through operators that Java overrides",
      "EXTENDS Naturals, Sequences\nA == Len(3)!Advance\nB == +(3)!Advance\nC == Len(3, 4)!Advance\nD == Len!Advance\nE == 1 + Append(<<>>, 1)!Tail",
      [
        ["line 3, col 13 to line 3, col 19", "Cannot find label `Advance'."],
        ["line 4, col 7 to line 4, col 9", "The operator + requires 2 arguments."],
        ["line 5, col 9 to line 5, col 14", "The operator Len requires 1 arguments."],
        ["line 6, col 6 to line 6, col 16", "The operator Len requires 1 arguments."],
        ["line 7, col 26 to line 7, col 29", "Cannot find label `Tail'."],
      ].map((error) => ({ location: `${error[0]} of module M`, message: error[1] })),
      [],
    ],
    [
      "labels inside the arguments of a rejected application",
      "H(a) == a\nOp(P(_)) == P(1, lab:: 2)\nG == H(1, lab:: 2) /\\ Undef(other:: 3) /\\ H(kept:: 1)!Nope\nA == G!lab\nB == G!other\nC == Op(Op(Op))!lab\nD == G!kept\nTHEOREM TRUE\n<1>1. H(1, lab:: 2) /\\ H(kept:: 1)!Nope /\\ H(lost:: 1, 2)!1\n  <2> QED BY <1>1!lab, <1>1!kept, <1>1!lost\n<1> QED",
      [
        ["line 3, col 14 to line 3, col 25", "The operator P requires 1 arguments."],
        ["line 4, col 7 to line 4, col 18", "The operator H requires 1 arguments."],
        ["line 4, col 23 to line 4, col 27", "Unknown operator: `Undef'."],
        ["line 4, col 55 to line 4, col 58", "Cannot find label `Nope'."],
        ["line 5, col 8 to line 5, col 10", "Cannot find label `lab'."],
        ["line 6, col 8 to line 6, col 12", "Cannot find label `other'."],
        [
          "line 7, col 9 to line 7, col 14",
          "An expression appears as argument number 1 (counting from 1) to operator 'Op', in a position an operator is required.",
        ],
        ["line 7, col 17 to line 7, col 19", "Cannot find label `lab'."],
        ["line 10, col 8 to line 10, col 19", "The operator H requires 1 arguments."],
        ["line 10, col 36 to line 10, col 39", "Cannot find label `Nope'."],
        ["line 10, col 45 to line 10, col 57", "The operator H requires 1 arguments."],
        ["line 11, col 19 to line 11, col 21", "Cannot find label `lab'."],
        ["line 11, col 40 to line 11, col 43", "Cannot find label `lost'."],
      ].map((error) => ({ location: `${error[0]} of module M`, message: error[1] })),
      [],
    ],
    [
      "a function applied to the wrong number of arguments",
      "f[n \\in {1}] == n\ng[a, b \\in {1}, <<c, d>> \\in {<<1, 2>>}] == a\nh[n \\in {1}] == IF n = 0 THEN 0 ELSE h[1, 2]\nA == f[1, 2] /\\ (f)[1, Undef]\nB == g[1, 2] /\\ g[<<1, 2, 3>>] /\\ g[1, 2, 3]\nC == LET k[n \\in {1}] == n IN k[1, 2]\nD == (lab:: f)[1, 2] /\\ f[1, lab2:: 2]\nE == D!lab /\\ D!lab2",
      [
        ["line 5, col 6 to line 5, col 12", "f", 1],
        ["line 5, col 17 to line 5, col 29", "f", 1],
        ["line 6, col 6 to line 6, col 12", "g", 3],
        ["line 7, col 31 to line 7, col 37", "k", 1],
        ["line 8, col 25 to line 8, col 38", "f", 1],
      ]
        .map((error) => ({
          location: `${error[0]} of module M`,
          message: `Function '${error[1]}' is defined with ${error[2]} parameters, but is applied to 2 arguments.`,
        }))
        .concat({
          location: "line 9, col 17 to line 9, col 20 of module M",
          message: "Cannot find label `lab2'.",
        }),
      [],
    ],
    [
      "declarations, assumptions, theorems, and USE between a RECURSIVE declaration and its definition",
      "RECURSIVE f(_)\nVARIABLES y,\n  z\nCONSTANT C\nASSUME TRUE\nTHEOREM T == TRUE\nUSE T\nf(n) == n\nVARIABLE w",
      [
        ["line 3, col 1 to line 4, col 3", "A VARIABLE declaration"],
        ["line 5, col 1 to line 5, col 10", "A declaration"],
        ["line 6, col 1 to line 6, col 11", "An ASSUME"],
        ["line 7, col 1 to line 7, col 17", "A THEOREM"],
        ["line 8, col 1 to line 8, col 5", "A USE or HIDE"],
      ].map((error) => ({
        location: `${error[0]} of module M`,
        message: `${error[1]} may not appear within a recursive definition section.`,
      })),
      [],
    ],
    [
      "a selection into a name defined twice",
      "Foo == 1 = 1\nFoo == TRUE\nX == Foo!1",
      [
        {
          location: "line 3, col 1 to line 3, col 11 of module M",
          message: "Operator Foo already defined or declared.",
        },
      ],
      [
        {
          location: "line 3, col 1 to line 3, col 11 of module M",
          message:
            "Multiple declarations or definitions for symbol Foo.  \nThis duplicates the one at line 2, col 1 to line 2, col 12 of module M.",
        },
      ],
    ],
    [
      "a selection from an inner module into a name defined twice",
      "Foo == 1 = 1\nFoo == TRUE\n---- MODULE Inner ----\nX == Foo!1\n====",
      [
        {
          location: "line 3, col 1 to line 3, col 11 of module M",
          message: "Operator Foo already defined or declared.",
        },
      ],
      [
        {
          location: "line 3, col 1 to line 3, col 11 of module M",
          message:
            "Multiple declarations or definitions for symbol Foo.  \nThis duplicates the one at line 2, col 1 to line 2, col 12 of module M.",
        },
      ],
    ],
    [
      "a selection through an instance into a name its module defines twice",
      "---- MODULE Inner ----\nFoo == 1 = 1\nLOCAL Foo == TRUE\n====\nI == INSTANCE Inner\nX == I!Foo!1",
      [
        {
          location: "line 4, col 1 to line 4, col 17 of module M",
          message: "Operator Foo already defined or declared.",
        },
      ],
      [
        {
          location: "line 4, col 1 to line 4, col 17 of module M",
          message:
            "Multiple declarations or definitions for symbol Foo.  \nThis duplicates the one at line 3, col 1 to line 3, col 12 of module M.",
        },
      ],
    ],
    [
      "a selection into a theorem name an instance imported first",
      "---- MODULE Base ----\nFoo == 1 = 1\n====\nINSTANCE Base\nTHEOREM Foo == TRUE\nX == Foo!1",
      [
        {
          location: "line 6, col 1 to line 6, col 19 of module M",
          message:
            "Multiply-defined symbol 'Foo': this definition or declaration conflicts \nwith the one at line 3, col 1 to line 3, col 12 of module M.",
        },
      ],
      [],
    ],
    [
      "a selection into a definition named like a later ASSUME/PROVE theorem",
      "Foo == {1, 2, 3}\nTHEOREM Foo == ASSUME TRUE PROVE TRUE\nX == Foo!3",
      [
        {
          location: "line 3, col 1 to line 3, col 37 of module M",
          message:
            "Multiply-defined symbol 'Foo': this definition or declaration conflicts \nwith the one at line 2, col 1 to line 2, col 16 of module M.",
        },
      ],
      [],
    ],
    [
      "a selection from an inner module into an ASSUME/PROVE theorem named like a later definition",
      "THEOREM Foo == ASSUME TRUE PROVE TRUE\nFoo == {1, 2, 3}\n---- MODULE Inner ----\nX == Foo!3\n====",
      [
        {
          location: "line 3, col 1 to line 3, col 16 of module M",
          message: "Operator Foo already defined or declared.",
        },
        {
          location: "line 3, col 1 to line 3, col 16 of module M",
          message:
            "Multiply-defined symbol 'Foo': this definition or declaration conflicts \nwith the one at line 2, col 1 to line 2, col 37 of module M.",
        },
        {
          location: "line 5, col 10 to line 5, col 10 of module M",
          message: "Nonexistent operand specified by `argument selector 3'.",
        },
      ],
      [],
    ],
    [
      "a selection from an inner module into an ASSUME/PROVE theorem",
      "THEOREM Foo == ASSUME TRUE PROVE TRUE\n---- MODULE Inner ----\nX == Foo!3\n====",
      [
        {
          location: "line 4, col 10 to line 4, col 10 of module M",
          message: "Nonexistent operand specified by `argument selector 3'.",
        },
      ],
      [],
    ],
    [
      "a definition named like an ASSUME/PROVE theorem a later INSTANCE imports",
      "---- MODULE Base ----\nTHEOREM Foo == ASSUME TRUE PROVE TRUE\n====\nFoo == {1, 2, 3}\nINSTANCE Base\nX == Foo!3",
      [
        {
          location: "line 3, col 1 to line 3, col 37 of module M",
          message:
            "Multiply-defined symbol 'Foo': this definition or declaration conflicts \nwith the one at line 5, col 1 to line 5, col 16 of module M.",
        },
      ],
      [],
    ],
    [
      "a definition named like an ASSUME/PROVE theorem an INSTANCE with substitutions imports",
      "---- MODULE Base ----\nCONSTANT c\nTHEOREM Foo == ASSUME c PROVE TRUE\n====\nFoo == 1\nINSTANCE Base WITH c <- TRUE",
      [
        {
          location: "line 7, col 1 to line 7, col 28 of module M",
          message:
            "Multiply-defined symbol 'Foo': this definition or declaration conflicts \nwith the one at line 6, col 1 to line 6, col 8 of module M.",
        },
      ],
      [],
    ],
    [
      "a definition named like an ASSUME/PROVE theorem an instanced module extends",
      "---- MODULE P ----\nTHEOREM Foo == ASSUME TRUE PROVE TRUE\n====\n---- MODULE Base ----\nEXTENDS P\n====\nFoo == 1\nINSTANCE Base",
      [
        {
          location: "line 3, col 1 to line 3, col 37 of module M",
          message:
            "Multiply-defined symbol 'Foo': this definition or declaration conflicts \nwith the one at line 8, col 1 to line 8, col 8 of module M.",
        },
      ],
      [],
    ],
    [
      "a selection into a theorem an instance with substitutions reuses from a module without parameters, which SANY never imports",
      "---- MODULE P ----\nTHEOREM Foo == ASSUME TRUE PROVE TRUE\n====\n---- MODULE Base ----\nEXTENDS P\nCONSTANT c\n====\nINSTANCE Base WITH c <- 1\nX == Foo!3",
      [
        {
          location: "line 10, col 6 to line 10, col 8 of module M",
          message: "Unknown operator: `Foo'.",
        },
      ],
      [],
    ],
    [
      "a definition named like one a LOCAL INSTANCE imports, at the instance",
      "---- MODULE Base ----\nFoo == 1\n====\nLOCAL INSTANCE Base\nFoo == 2",
      [
        {
          location: "line 6, col 1 to line 6, col 8 of module M",
          message: "Operator Foo already defined or declared.",
        },
      ],
      [
        {
          location: "line 6, col 1 to line 6, col 8 of module M",
          message:
            "Multiple declarations or definitions for symbol Foo.  \nThis duplicates the one at line 5, col 1 to line 5, col 19 of module M.",
        },
      ],
    ],
    [
      "a definition named like an ASSUME/PROVE theorem a LOCAL INSTANCE imports, at the instance",
      "---- MODULE Base ----\nTHEOREM Foo == ASSUME TRUE PROVE TRUE\n====\nLOCAL INSTANCE Base\nFoo == 1",
      [
        {
          location: "line 6, col 1 to line 6, col 8 of module M",
          message: "Operator Foo already defined or declared.",
        },
        {
          location: "line 6, col 1 to line 6, col 8 of module M",
          message:
            "Multiply-defined symbol 'Foo': this definition or declaration conflicts \nwith the one at line 5, col 1 to line 5, col 19 of module M.",
        },
      ],
      [],
    ],
    [
      "an ASSUME/PROVE theorem a LOCAL INSTANCE imports after a definition of its name, at the instance",
      "---- MODULE Base ----\nTHEOREM Foo == ASSUME TRUE PROVE TRUE\n====\nFoo == 1\nLOCAL INSTANCE Base",
      [
        {
          location: "line 6, col 1 to line 6, col 19 of module M",
          message:
            "Multiply-defined symbol 'Foo': this definition or declaration conflicts \nwith the one at line 5, col 1 to line 5, col 8 of module M.",
        },
      ],
      [],
    ],
    [
      "a selection into an ASSUME/PROVE theorem an INSTANCE imports",
      "---- MODULE Base ----\nTHEOREM Foo == ASSUME TRUE PROVE TRUE\n====\nINSTANCE Base\nX == Foo!3",
      [
        {
          location: "line 6, col 10 to line 6, col 10 of module M",
          message: "Nonexistent operand specified by `argument selector 3'.",
        },
      ],
      [],
    ],
    [
      "a selection through a named instance into an ASSUME/PROVE theorem",
      "---- MODULE Base ----\nTHEOREM Foo == ASSUME TRUE PROVE TRUE\n====\nI == INSTANCE Base\nX == I!Foo!3",
      [
        {
          location: "line 6, col 12 to line 6, col 12 of module M",
          message: "Nonexistent operand specified by `argument selector 3'.",
        },
      ],
      [],
    ],
    [
      "a selection through a named instance into the NEW clause of a theorem",
      "---- MODULE Base ----\nTHEOREM Foo == ASSUME NEW y PROVE y = y\n====\nI == INSTANCE Base\nX == I!Foo!1",
      [
        {
          location: "line 6, col 6 to line 6, col 12 of module M",
          message: "Selected a NEW declaration as an expression or operator.",
        },
      ],
      [],
    ],
    [
      "an ASSUME/PROVE theorem a named instance imports, used as an expression",
      "---- MODULE Base ----\nTHEOREM Foo == ASSUME TRUE PROVE TRUE\n====\nI == INSTANCE Base\nX == I!Foo",
      [
        {
          location: "line 6, col 6 to line 6, col 10 of module M",
          message: "ASSUME/PROVE used where an expression is required.",
        },
      ],
      [],
    ],
    [
      "an ASSUME/PROVE theorem an instance with a parameter imports, used as an expression or operator",
      "---- MODULE Base ----\nTHEOREM Foo == ASSUME NEW y PROVE y = y\n====\nI(p) == INSTANCE Base\nX == I(1)!Foo\nOp(G(_)) == 1\nZ == Op(I!Foo)",
      [
        {
          location: "line 6, col 6 to line 6, col 13 of module M",
          message: "ASSUME/PROVE used where an expression is required.",
        },
        {
          location: "line 8, col 9 to line 8, col 13 of module M",
          message: "ASSUME/PROVE used where an expression is required.",
        },
        {
          location: "line 8, col 6 to line 8, col 14 of module M",
          message: "Argument number 1 to operator 'Op' \nshould be a 1-parameter operator.",
        },
      ],
      [],
    ],
    [
      "selections whose names before an operand name no symbol",
      "X == J!Ta!1\nUSE J!Ti!1\nLEMMA J!K!Ta!<<",
      [
        {
          location: "line 2, col 6 to line 2, col 9 of module M",
          message: "Unknown operator: `J!Ta'.",
        },
        {
          location: "line 3, col 5 to line 3, col 8 of module M",
          message: "Unknown operator: `J!Ti'.",
        },
        {
          location: "line 4, col 7 to line 4, col 12 of module M",
          message: "Unknown operator: `J!K!Ta'.",
        },
      ],
      [],
    ],
    [
      "a selection of a label and an operand of a variable",
      "VARIABLE y\nX == y!Ta!1",
      [
        {
          location: "line 3, col 6 to line 3, col 6 of module M",
          message: "Cannot take subexpression of `y'.",
        },
      ],
      [],
    ],
    [
      "the statement of a theorem named like an earlier definition",
      "Foo == 1 = 1\nBar == 1\nTHEOREM Bar == Foo!1 = Undefined",
      [
        {
          location: "line 4, col 24 to line 4, col 32 of module M",
          message: "Unknown operator: `Undefined'.",
        },
        {
          location: "line 4, col 1 to line 4, col 32 of module M",
          message:
            "Multiply-defined symbol 'Bar': this definition or declaration conflicts \nwith the one at line 3, col 1 to line 3, col 8 of module M.",
        },
      ],
      [],
    ],
    [
      "named <*> steps, each as a semantic error",
      "THEOREM TRUE\n<*>abc 1\n<*>def QED",
      [
        {
          location: "line 3, col 1 to line 3, col 6 of module M",
          message: "<*> and <+> cannot be used for a named step.",
        },
        {
          location: "line 4, col 1 to line 4, col 6 of module M",
          message: "<*> and <+> cannot be used for a named step.",
        },
      ],
      [],
    ],
    [
      "a named <+> step as a semantic error, not a parse error",
      "THEOREM TRUE\n<1>1. TRUE\n<+>a. TRUE\n<2> QED\n<1> QED",
      [
        {
          location: "line 4, col 1 to line 4, col 5 of module M",
          message: "<*> and <+> cannot be used for a named step.",
        },
      ],
      [],
    ],
    [
      "named <+> and <*> steps that take one step number",
      "THEOREM TRUE\n<1>1. TRUE\n  <+>1. TRUE\n  <*>1. DEFINE D == 1\n  <*> QED\n<1> QED",
      [
        {
          location: "line 4, col 3 to line 4, col 7 of module M",
          message: "<*> and <+> cannot be used for a named step.",
        },
        {
          location: "line 5, col 3 to line 5, col 7 of module M",
          message: "<*> and <+> cannot be used for a named step.",
        },
        {
          location: "line 5, col 3 to line 5, col 21 of module M",
          message:
            "Multiply-defined symbol '<2>1': this definition or declaration conflicts \nwith the one at line 4, col 3 to line 4, col 7 of module M.",
        },
      ],
      [],
    ],
    [
      "a named <*> step before the errors in its body",
      "THEOREM TRUE\n<*>a. Undefined\n<*> QED",
      [
        {
          location: "line 3, col 1 to line 3, col 5 of module M",
          message: "<*> and <+> cannot be used for a named step.",
        },
        {
          location: "line 3, col 7 to line 3, col 15 of module M",
          message: "Unknown operator: `Undefined'.",
        },
      ],
      [],
    ],
    [
      "an assertion numbered like an earlier USE step, which keeps the number",
      "Op == 1\nTHEOREM TRUE\n<1>3. USE DEF Op\n<1>3. TRUE\n  <2>1. <1>3\n  <2> QED\n<1> QED",
      [
        {
          location: "line 5, col 1 to line 5, col 5 of module M",
          message:
            "Multiply-defined symbol '<1>3': this definition or declaration conflicts \nwith the one at line 4, col 1 to line 4, col 16 of module M.",
        },
        {
          location: "line 6, col 9 to line 6, col 12 of module M",
          message: "Step number of non-expression step used as an expression.",
        },
      ],
      [],
    ],
    [
      "a DEFINE step numbered like an earlier assertion, which keeps the number",
      "THEOREM TRUE\n<1>3. TRUE\n<1>3. DEFINE D == 1\n<1>4. TRUE\n  BY DEF <1>3\n<1> QED",
      [
        {
          location: "line 4, col 1 to line 4, col 19 of module M",
          message:
            "Multiply-defined symbol '<1>3': this definition or declaration conflicts \nwith the one at line 3, col 1 to line 3, col 5 of module M.",
        },
        {
          location: "line 6, col 10 to line 6, col 13 of module M",
          message: "DEF clause entry should describe a defined operator.",
        },
        { location: "line 6, col 3 to line 6, col 13 of module M", message: "Empty BY" },
      ],
      [],
    ],
    [
      "a DEFINE step numbered like an earlier PICK step",
      "THEOREM TRUE\n<1>3. PICK y \\in {1} : TRUE\n  OBVIOUS\n<1>3. DEFINE D == y\n<1> QED",
      [
        {
          location: "line 5, col 1 to line 5, col 19 of module M",
          message:
            "Multiply-defined symbol '<1>3': this definition or declaration conflicts \nwith the one at line 3, col 1 to line 3, col 5 of module M.",
        },
      ],
      [],
    ],
    [
      "a HIDE step numbered like an earlier SUFFICES step, after the errors in its body",
      "THEOREM TRUE\n<1>3. SUFFICES ASSUME NEW c PROVE TRUE\n  OBVIOUS\n<1>3. HIDE DEF Init\n<1> QED",
      [
        {
          location: "line 5, col 16 to line 5, col 19 of module M",
          message: "Unknown operator: `Init'.",
        },
        {
          location: "line 5, col 16 to line 5, col 19 of module M",
          message: "DEF clause entry should describe a defined operator.",
        },
        {
          location: "line 5, col 7 to line 5, col 19 of module M",
          message: "Empty USE or HIDE statement.",
        },
        {
          location: "line 5, col 1 to line 5, col 19 of module M",
          message:
            "Multiply-defined symbol '<1>3': this definition or declaration conflicts \nwith the one at line 3, col 1 to line 3, col 5 of module M.",
        },
      ],
      [],
    ],
    [
      "standard operators of an instance with parameters, applied without them",
      "S(a) == INSTANCE Sequences\nAp(Op(_, _)) == 1\nX == S(1)!Append(<<5>>)\nY == S(1)!Len\nZ == Ap(S!Append)",
      [
        {
          location: "line 4, col 17 to line 4, col 23 of module M",
          message: "The operator S!Append requires 2 arguments.",
        },
        {
          location: "line 5, col 6 to line 5, col 13 of module M",
          message: "The operator S!Len requires 1 arguments.",
        },
        {
          location: "line 6, col 9 to line 6, col 16 of module M",
          message: "Expected arity 2 but found operator of arity 3.",
        },
        {
          location: "line 6, col 6 to line 6, col 17 of module M",
          message: "Argument number 1 to operator 'Ap' \nshould be a 2-parameter operator.",
        },
      ],
      [],
    ],
    [
      "a RECURSIVE operator named after a constant, whose definition uses the constant",
      "CONSTANT k\nRECURSIVE k(_)\nk(a) == k",
      [
        {
          location: "line 3, col 11 to line 3, col 14 of module M",
          message:
            "Multiply-defined symbol 'k': this definition or declaration conflicts \nwith the one at line 2, col 10 to line 2, col 10 of module M.",
        },
        {
          location: "line 4, col 1 to line 4, col 9 of module M",
          message: "Operator k already defined or declared.",
        },
        {
          location: "line 4, col 1 to line 4, col 9 of module M",
          message:
            "Multiply-defined symbol 'k': this definition or declaration conflicts \nwith the one at line 2, col 10 to line 2, col 10 of module M.",
        },
        {
          location: "line 5, col 1 to line 5, col 10 of module M",
          message: "A VARIABLE declaration may not appear within a recursive definition section.",
        },
        {
          location: "line 3, col 11 to line 3, col 14 of module M",
          message: "Symbol k declared in RECURSIVE statement but not defined.",
        },
      ],
      [],
    ],
    [
      "a RECURSIVE operator named after a constant, and a definition before it that uses the constant",
      "CONSTANT k\nRECURSIVE k(_)\nF == k\nk(a) == 1",
      [
        {
          location: "line 3, col 11 to line 3, col 14 of module M",
          message:
            "Multiply-defined symbol 'k': this definition or declaration conflicts \nwith the one at line 2, col 10 to line 2, col 10 of module M.",
        },
        {
          location: "line 5, col 1 to line 5, col 9 of module M",
          message: "Operator k already defined or declared.",
        },
        {
          location: "line 5, col 1 to line 5, col 9 of module M",
          message:
            "Multiply-defined symbol 'k': this definition or declaration conflicts \nwith the one at line 2, col 10 to line 2, col 10 of module M.",
        },
        {
          location: "line 6, col 1 to line 6, col 10 of module M",
          message: "A VARIABLE declaration may not appear within a recursive definition section.",
        },
        {
          location: "line 3, col 11 to line 3, col 14 of module M",
          message: "Symbol k declared in RECURSIVE statement but not defined.",
        },
      ],
      [],
    ],
    [
      "an inner module that uses an instance with parameters without arguments",
      "---- MODULE A ----\n====\nI(a) == INSTANCE A\n---- MODULE In ----\nF == I\n====",
      [
        {
          location: "line 6, col 6 to line 6, col 6 of module M",
          message: "The operator I requires 1 arguments.",
        },
      ],
      [],
    ],
    [
      "an inner module that declares a constant named after an instance",
      "---- MODULE A ----\n====\nI == INSTANCE A\n---- MODULE In ----\nCONSTANT I\n====",
      [
        {
          location: "line 6, col 10 to line 6, col 10 of module M",
          message:
            "Multiply-defined symbol 'I': this definition or declaration conflicts \nwith the one at line 4, col 1 to line 4, col 15 of module M.",
        },
      ],
      [],
    ],
    [
      "a substitution of an operator that a variable redeclares",
      "EXTENDS Sequences\nVARIABLE Len\n---- MODULE C ----\nCONSTANT c\n====\nINSTANCE C WITH c <- Len",
      [
        {
          location: "line 3, col 10 to line 3, col 12 of module M",
          message:
            "Multiply-defined symbol 'Len': this definition or declaration conflicts \nwith the one at line 25, col 1 to line 25, col 44 of module Sequences.",
        },
        {
          location: "line 7, col 22 to line 7, col 24 of module M",
          message: "The operator Len requires 1 arguments.",
        },
      ],
      [],
    ],
    [
      "a substitution of an operator that a variable and a definition redeclare",
      "EXTENDS Sequences\nVARIABLE Len\nLen == 1\n---- MODULE C ----\nCONSTANT c\n====\nINSTANCE C WITH c <- Len",
      [
        {
          location: "line 3, col 10 to line 3, col 12 of module M",
          message:
            "Multiply-defined symbol 'Len': this definition or declaration conflicts \nwith the one at line 25, col 1 to line 25, col 44 of module Sequences.",
        },
        {
          location: "line 4, col 1 to line 4, col 8 of module M",
          message: "Operator Len already defined or declared.",
        },
        {
          location: "line 4, col 1 to line 4, col 8 of module M",
          message:
            "Multiply-defined symbol 'Len': this definition or declaration conflicts \nwith the one at line 25, col 1 to line 25, col 44 of module Sequences.",
        },
        {
          location: "line 8, col 22 to line 8, col 24 of module M",
          message: "The operator Len requires 1 arguments.",
        },
      ],
      [],
    ],
    [
      "an instance of a constant that conflicts with a definition before the module",
      "Op(k) == k\n---- MODULE In ----\nCONSTANT Op, S\n====\nINSTANCE In WITH S <- 1",
      [
        {
          location: "line 4, col 10 to line 4, col 11 of module M",
          message:
            "Multiply-defined symbol 'Op': this definition or declaration conflicts \nwith the one at line 2, col 1 to line 2, col 10 of module M.",
        },
      ],
      [],
    ],
    [
      "an instance of a constant that conflicts with a definition before it",
      "---- MODULE In ----\nOp(k) == k\nCONSTANT Op, S\n====\nINSTANCE In WITH S <- 1",
      [
        {
          location: "line 4, col 10 to line 4, col 11 of module M",
          message:
            "Multiply-defined symbol 'Op': this definition or declaration conflicts \nwith the one at line 3, col 1 to line 3, col 10 of module M.",
        },
      ],
      [],
    ],
    [
      "a substitution for a constant that conflicts with a definition before it",
      "---- MODULE In ----\nOp(k) == k\nCONSTANT Op, S\n====\nINSTANCE In WITH Op <- 1, S <- 1",
      [
        {
          location: "line 4, col 10 to line 4, col 11 of module M",
          message:
            "Multiply-defined symbol 'Op': this definition or declaration conflicts \nwith the one at line 3, col 1 to line 3, col 10 of module M.",
        },
        {
          location: "line 6, col 18 to line 6, col 19 of module M",
          message:
            "Identifier 'Op' is not a legal target of a substitution. \nA legal target must be a declared CONSTANT or VARIABLE in the module being instantiated. \n(Also, check for warnings about multiple declarations of this same identifier.)",
        },
      ],
      [],
    ],
    [
      "an instance of a constant that conflicts with an instance before it",
      "---- MODULE A ----\n====\n---- MODULE In ----\nI == INSTANCE A\nCONSTANT I\n====\nINSTANCE In",
      [
        {
          location: "line 6, col 10 to line 6, col 10 of module M",
          message:
            "Multiply-defined symbol 'I': this definition or declaration conflicts \nwith the one at line 5, col 1 to line 5, col 15 of module M.",
        },
      ],
      [],
    ],
    [
      "an instance of a constant that conflicts with a theorem before it",
      "---- MODULE In ----\nTHEOREM Op == TRUE\nCONSTANT Op, S\n====\nINSTANCE In WITH S <- 1",
      [
        {
          location: "line 4, col 10 to line 4, col 11 of module M",
          message:
            "Multiply-defined symbol 'Op': this definition or declaration conflicts \nwith the one at line 3, col 1 to line 3, col 18 of module M.",
        },
      ],
      [],
    ],
    [
      "a substitution for a constant that conflicts with an operator before the module",
      "EXTENDS Sequences\n---- MODULE In ----\nCONSTANT Len, S\n====\nINSTANCE In WITH Len <- 1, S <- 1",
      [
        {
          location: "line 4, col 10 to line 4, col 12 of module M",
          message:
            "Multiply-defined symbol 'Len': this definition or declaration conflicts \nwith the one at line 25, col 1 to line 25, col 44 of module Sequences.",
        },
        {
          location: "line 6, col 18 to line 6, col 20 of module M",
          message:
            "Identifier 'Len' is not a legal target of a substitution. \nA legal target must be a declared CONSTANT or VARIABLE in the module being instantiated. \n(Also, check for warnings about multiple declarations of this same identifier.)",
        },
      ],
      [],
    ],
    [
      "an instance of a variable that conflicts with a constant",
      "---- MODULE In ----\nCONSTANT k\nVARIABLE k\n====\nINSTANCE In",
      [
        {
          location: "line 4, col 10 to line 4, col 10 of module M",
          message:
            "Multiply-defined symbol 'k': this definition or declaration conflicts \nwith the one at line 3, col 10 to line 3, col 10 of module M.",
        },
        {
          location: "line 6, col 1 to line 6, col 11 of module M",
          message:
            "Substitution missing for symbol k declared at line 3, col 10 to line 3, col 10 of module M \nand instantiated in module M.",
        },
      ],
      [],
    ],
    [
      "an inner module that uses an ASSUME/PROVE theorem as an expression",
      "THEOREM T == ASSUME NEW a, a \\in {1} PROVE a = a\n---- MODULE In ----\nF == T\n====",
      [
        {
          location: "line 4, col 6 to line 4, col 6 of module M",
          message: "ASSUME/PROVE used where an expression is required.",
        },
      ],
      [],
    ],
    [
      "an inner module that selects the NEW of an ASSUME/PROVE theorem",
      "THEOREM T == ASSUME NEW a, a \\in {1} PROVE a = a\n---- MODULE In ----\nF == T!1\n====",
      [
        {
          location: "line 4, col 6 to line 4, col 8 of module M",
          message: "Selected a NEW declaration as an expression or operator.",
        },
      ],
      [],
    ],
    [
      "an inner module that selects an assumption past the NEW of an ASSUME/PROVE theorem",
      "THEOREM T == ASSUME NEW a, a \\in {1} PROVE a = a\n---- MODULE In ----\nF == T!2\n====",
      [
        {
          location: "line 4, col 8 to line 4, col 8 of module M",
          message:
            "Accessing ASSUME/PROVE clause within the scope of a declaration\n from outside that declaration's scope.",
        },
      ],
      [],
    ],
    [
      "an extended constant that an instance's operator after it redeclares",
      "---- MODULE Z ----\nOp(a) == a\n====\n---- MODULE A ----\nCONSTANT Op\nINSTANCE Z\n====\n---- MODULE B ----\nEXTENDS A\nF == Op(1)\n====",
      [
        {
          location: "line 3, col 1 to line 3, col 10 of module M",
          message:
            "Multiply-defined symbol 'Op': this definition or declaration conflicts \nwith the one at line 6, col 10 to line 6, col 11 of module M.",
        },
        {
          location: "line 11, col 8 to line 11, col 10 of module M",
          message: "The operator Op requires 0 arguments.",
        },
      ],
      [],
    ],
    [
      "an extended constant that an instance's name after it redeclares",
      "---- MODULE Z ----\n====\n---- MODULE A ----\nCONSTANT I\nI == INSTANCE Z\n====\n---- MODULE B ----\nEXTENDS A\nF == I\n====",
      [
        {
          location: "line 6, col 1 to line 6, col 15 of module M",
          message:
            "Multiply-defined symbol 'I': this definition or declaration conflicts \nwith the one at line 5, col 10 to line 5, col 10 of module M.",
        },
      ],
      [],
    ],
    [
      "a use of a function named like its own bound name",
      "f[f \\in {1}] == 1\nG == f",
      [
        {
          location: "line 2, col 1 to line 2, col 17 of module M",
          message: "Function name `f' already defined or declared.",
        },
        {
          location: "line 3, col 6 to line 3, col 6 of module M",
          message: "Unknown operator: `f'.",
        },
      ],
      [],
    ],
    [
      "an inner module's use of a function named like its own bound name",
      "f[f \\in {1}] == 1\n---- MODULE In ----\nG == f\n====",
      [
        {
          location: "line 2, col 1 to line 2, col 17 of module M",
          message: "Function name `f' already defined or declared.",
        },
        {
          location: "line 4, col 6 to line 4, col 6 of module M",
          message: "Unknown operator: `f'.",
        },
      ],
      [],
    ],
    [
      "a declaration in an inner module in a recursive definition section",
      "RECURSIVE F(_)\n---- MODULE Inner ----\nCONSTANT c\nF(a) == a\n====",
      [
        {
          location: "line 3, col 1 to line 6, col 4 of module M",
          message: "A MODULE  may not appear within a recursive definition section.",
        },
        {
          location: "line 4, col 1 to line 4, col 10 of module M",
          message: "A declaration may not appear within a recursive definition section.",
        },
      ],
      [],
    ],
    [
      "a declaration after an inner module in a recursive definition section",
      "RECURSIVE F(_)\n---- MODULE Inner ----\nCONSTANT c\n====\nCONSTANT d",
      [
        {
          location: "line 3, col 1 to line 5, col 4 of module M",
          message: "A MODULE  may not appear within a recursive definition section.",
        },
        {
          location: "line 4, col 1 to line 4, col 10 of module M",
          message: "A declaration may not appear within a recursive definition section.",
        },
        {
          location: "line 2, col 11 to line 2, col 14 of module M",
          message: "Symbol F declared in RECURSIVE statement but not defined.",
        },
      ],
      [],
    ],
    [
      "a declaration after an inner module's definition of a RECURSIVE operator",
      "RECURSIVE F(_)\n---- MODULE Inner ----\nF(a) == a\nCONSTANT c\n====\nCONSTANT d",
      [
        {
          location: "line 3, col 1 to line 6, col 4 of module M",
          message: "A MODULE  may not appear within a recursive definition section.",
        },
      ],
      [],
    ],
    [
      "a definition of a RECURSIVE operator that an inner module defined",
      "RECURSIVE F(_)\n---- MODULE Inner ----\nF(a) == a\n====\nF(a) == a",
      [
        {
          location: "line 3, col 1 to line 5, col 4 of module M",
          message: "A MODULE  may not appear within a recursive definition section.",
        },
        {
          location: "line 6, col 1 to line 6, col 9 of module M",
          message: "Operator F already defined or declared.",
        },
      ],
      [
        {
          location: "line 6, col 1 to line 6, col 9 of module M",
          message:
            "Multiple declarations or definitions for symbol F.  \nThis duplicates the one at line 4, col 1 to line 4, col 9 of module M.",
        },
      ],
    ],
    [
      "a use of a RECURSIVE operator that an inner module defined",
      "RECURSIVE F(_)\n---- MODULE Inner ----\nF(a) == a\n====\nG == F(1)",
      [
        {
          location: "line 3, col 1 to line 5, col 4 of module M",
          message: "A MODULE  may not appear within a recursive definition section.",
        },
      ],
      [],
    ],
    [
      "a second inner module's definition of a RECURSIVE operator",
      "RECURSIVE F(_)\n---- MODULE Inner ----\nF(a) == a\n====\n---- MODULE Inner2 ----\nF(a) == a\n====",
      [
        {
          location: "line 3, col 1 to line 5, col 4 of module M",
          message: "A MODULE  may not appear within a recursive definition section.",
        },
        {
          location: "line 7, col 1 to line 7, col 9 of module M",
          message: "Operator F already defined or declared.",
        },
      ],
      [
        {
          location: "line 7, col 1 to line 7, col 9 of module M",
          message:
            "Multiple declarations or definitions for symbol F.  \nThis duplicates the one at line 4, col 1 to line 4, col 9 of module M.",
        },
      ],
    ],
    [
      "an instance's use of a RECURSIVE operator that its inner module defined",
      "RECURSIVE F(_)\n---- MODULE Inner ----\nF(a) == a\n====\nI == INSTANCE Inner\nG == I!F(1)",
      [
        {
          location: "line 3, col 1 to line 5, col 4 of module M",
          message: "A MODULE  may not appear within a recursive definition section.",
        },
        {
          location: "line 7, col 6 to line 7, col 8 of module M",
          message: "Unknown operator: `I!F'.",
        },
      ],
      [],
    ],
    [
      "an inner module's uses of a RECURSIVE operator defined with another arity",
      "RECURSIVE F(_)\nF == 1\n---- MODULE Inner ----\nU == F(1)\nV == F\n====",
      [
        {
          location: "line 3, col 1 to line 3, col 6 of module M",
          message: "Definition of F has different arity than its RECURSIVE declaration.",
        },
        {
          location: "line 5, col 6 to line 5, col 9 of module M",
          message:
            "Wrong number of arguments (1) given to operator 'F', \nwhich requires 0 arguments.",
        },
        {
          location: "line 6, col 6 to line 6, col 6 of module M",
          message: "The operator F requires 1 arguments.",
        },
      ],
      [],
    ],
    [
      "uses through EXTENDS and instances of a RECURSIVE operator defined with another arity",
      "---- MODULE A ----\nRECURSIVE F(_)\nF == 1\n====\n---- MODULE B ----\nEXTENDS A\nU == F(1)\nV == F\n====\n---- MODULE C ----\nLOCAL INSTANCE A\nW == F(1)\nX == F\n====\nI == INSTANCE A\nY == I!F(1)\nZ == I!F",
      [
        {
          location: "line 4, col 1 to line 4, col 6 of module M",
          message: "Definition of F has different arity than its RECURSIVE declaration.",
        },
        {
          location: "line 8, col 6 to line 8, col 9 of module M",
          message:
            "Wrong number of arguments (1) given to operator 'F', \nwhich requires 0 arguments.",
        },
        {
          location: "line 9, col 6 to line 9, col 6 of module M",
          message: "The operator F requires 1 arguments.",
        },
        {
          location: "line 13, col 7 to line 13, col 9 of module M",
          message: "The operator F requires 0 arguments.",
        },
        {
          location: "line 17, col 9 to line 17, col 11 of module M",
          message: "The operator I!F requires 0 arguments.",
        },
      ],
      [],
    ],
    [
      "uses through an unnamed instance of a RECURSIVE operator defined with another arity",
      "---- MODULE A ----\nRECURSIVE F(_)\nF == 1\n====\nINSTANCE A\nU == F(1)\nV == F",
      [
        {
          location: "line 4, col 1 to line 4, col 6 of module M",
          message: "Definition of F has different arity than its RECURSIVE declaration.",
        },
        {
          location: "line 7, col 6 to line 7, col 9 of module M",
          message:
            "Wrong number of arguments (1) given to operator 'F', \nwhich requires 0 arguments.",
        },
        {
          location: "line 8, col 6 to line 8, col 6 of module M",
          message: "The operator F requires 1 arguments.",
        },
      ],
      [],
    ],
    [
      "a deeper module's uses of a RECURSIVE operator that an inner module defined with another arity",
      "RECURSIVE G(_)\n---- MODULE Inner ----\nG(a, b) == 1\n---- MODULE Deeper ----\nU == G(1)\nV == G(1, 2)\n====\n====",
      [
        {
          location: "line 3, col 1 to line 9, col 4 of module M",
          message: "A MODULE  may not appear within a recursive definition section.",
        },
        {
          location: "line 4, col 1 to line 4, col 12 of module M",
          message: "Definition of G has different arity than its RECURSIVE declaration.",
        },
        {
          location: "line 6, col 6 to line 6, col 9 of module M",
          message:
            "Wrong number of arguments (1) given to operator 'G', \nwhich requires 2 arguments.",
        },
        {
          location: "line 7, col 7 to line 7, col 12 of module M",
          message: "The operator G requires 1 arguments.",
        },
      ],
      [],
    ],
    [
      "an inner module's definition with the declared arity of a RECURSIVE operator defined with another",
      "RECURSIVE F(_)\nF == 1\n---- MODULE Inner ----\nF(a) == 2\n====",
      [
        {
          location: "line 3, col 1 to line 3, col 6 of module M",
          message: "Definition of F has different arity than its RECURSIVE declaration.",
        },
        {
          location: "line 5, col 1 to line 5, col 9 of module M",
          message: "Operator F already defined or declared.",
        },
      ],
      [
        {
          location: "line 5, col 1 to line 5, col 9 of module M",
          message:
            "Multiple declarations or definitions for symbol F.  \nThis duplicates the one at line 3, col 1 to line 3, col 6 of module M.",
        },
      ],
    ],
    [
      "an instance's uses of a RECURSIVE operator that nothing defines",
      "---- MODULE A ----\nRECURSIVE G\n====\nI == INSTANCE A\nU == I!G(1)\nV == I!G",
      [
        {
          location: "line 3, col 11 to line 3, col 11 of module M",
          message: "Symbol G declared in RECURSIVE statement but not defined.",
        },
        {
          location: "line 6, col 9 to line 6, col 11 of module M",
          message: "The operator I!G requires 0 arguments.",
        },
      ],
      [],
    ],
    [
      "an extending module's uses of a RECURSIVE operator that nothing defines",
      "---- MODULE A ----\nRECURSIVE G(_)\n====\n---- MODULE B ----\nEXTENDS A\nU == G(1)\nV == G\n====",
      [
        {
          location: "line 3, col 11 to line 3, col 14 of module M",
          message: "Symbol G declared in RECURSIVE statement but not defined.",
        },
        {
          location: "line 8, col 6 to line 8, col 6 of module M",
          message: "The operator G requires 1 arguments.",
        },
      ],
      [],
    ],
    [
      "selections whose first name SANY binds before an instance of that name",
      "---- MODULE Inner ----\nFoo == 2 = 2\n====\nI == 1 = 1\nI == INSTANCE Inner\nASSUME J == 1 = 1\nJ == INSTANCE Inner\nCONSTANT K\nK == INSTANCE Inner\nL == INSTANCE Inner\nASSUME L == 1 = 1\nN == 1 = 1\nN(a) == INSTANCE Inner\nO == INSTANCE Inner\nCONSTANT O\nA == I!Foo\nB == J!Foo\nC == K!Foo\nD == L!Foo\nE == L!1!1\nG == O!Foo\nTHEOREM TRUE BY N(2)!Foo, O!Foo",
      [
        ...[
          ["I", "6, col 1 to line 6, col 19", "5, col 1 to line 5, col 10"],
          ["J", "8, col 1 to line 8, col 19", "7, col 1 to line 7, col 17"],
          ["K", "10, col 1 to line 10, col 19", "9, col 10 to line 9, col 10"],
          ["L", "12, col 1 to line 12, col 17", "11, col 1 to line 11, col 19"],
          ["N", "14, col 1 to line 14, col 22", "13, col 1 to line 13, col 10"],
          ["O", "16, col 10 to line 16, col 10", "15, col 1 to line 15, col 19"],
        ].map((entry) => ({
          location: `line ${entry[1]} of module M`,
          message: `Multiply-defined symbol '${entry[0]}': this definition or declaration conflicts \nwith the one at line ${entry[2]} of module M.`,
        })),
        ...[
          ["17, col 8 to line 17, col 10", "Cannot find label `Foo'."],
          ["18, col 8 to line 18, col 10", "Cannot find label `Foo'."],
          ["19, col 6 to line 19, col 6", "Cannot take subexpression of `K'."],
          ["21, col 6 to line 21, col 6", "Unknown operator: `L'."],
          ["23, col 18 to line 23, col 20", "The operator N requires 0 arguments."],
        ].map((entry) => ({ location: `line ${entry[0]} of module M`, message: entry[1] })),
      ],
      [],
    ],
    [
      "selections whose first name is a constant, where an unnamed instance imports the whole name",
      "---- MODULE Inner ----\nFoo == 2 = 2\n====\n---- MODULE Base ----\nP == INSTANCE Inner\n====\nINSTANCE Base\nCONSTANT P\nF == P!Foo\nTHEOREM TRUE BY P!Foo",
      ["10, col 6 to line 10, col 6", "11, col 17 to line 11, col 17"].map((range) => ({
        location: `line ${range} of module M`,
        message: "Cannot take subexpression of `P'.",
      })),
      [],
    ],
    [
      "a selection past a constant's name into a definition that an unnamed instance imports",
      "---- MODULE Inner ----\nFoo == 2 = 2\n====\n---- MODULE Base ----\nP == INSTANCE Inner\n====\nINSTANCE Base\nCONSTANT P\nF == P!Foo!1\nTHEOREM TRUE BY P!Foo!1",
      ["10, col 6 to line 10, col 6", "11, col 17 to line 11, col 17"].map((range) => ({
        location: `line ${range} of module M`,
        message: "Cannot take subexpression of `P'.",
      })),
      [],
    ],
    [
      "a selection past a constant's name into a definition with too few arguments",
      "---- MODULE Inner ----\nFoo == 2 = 2\n====\n---- MODULE Base ----\nR(a) == INSTANCE Inner\n====\nINSTANCE Base\nCONSTANT R\nCONSTANT Q\nQ(a) == INSTANCE Inner\nX == R!Foo!1\nY == Q!Foo!1",
      [
        [
          "11, col 1 to line 11, col 22",
          "Multiply-defined symbol 'Q': this definition or declaration conflicts \nwith the one at line 10, col 10 to line 10, col 10 of module M.",
        ],
        ["12, col 6 to line 12, col 6", "Cannot take subexpression of `R'."],
        ["13, col 6 to line 13, col 6", "Cannot take subexpression of `Q'."],
      ].map((entry) => ({ location: `line ${entry[0]} of module M`, message: entry[1] })),
      [],
    ],
    [
      "an instance with the wrong number of arguments before a selector that is not a name",
      "---- MODULE Inner ----\nFoo == 1\n====\nI(a) == INSTANCE Inner\nJ == INSTANCE Inner\nX == I!:\nY == J(2)!1\nZ == I!<<\nW == J!:\nTHEOREM TRUE BY I!1",
      [
        ["line 7, col 6 to line 7, col 8", "The operator I requires 1 arguments."],
        ["line 8, col 7 to line 8, col 9", "The operator J requires 0 arguments."],
        ["line 9, col 6 to line 9, col 9", "The operator I requires 1 arguments."],
        ["line 10, col 6 to line 10, col 6", "Unknown operator: `J'."],
        ["line 11, col 17 to line 11, col 19", "The operator I requires 1 arguments."],
      ].map((entry) => ({ location: `${entry[0]} of module M`, message: entry[1] })),
      [],
    ],
    [
      "an instance with parameters used as a fact without arguments",
      "---- MODULE Inner ----\nFoo == 2 = 2\n---- MODULE Deep ----\n====\nK(b) == INSTANCE Deep\n====\nI(a) == INSTANCE Inner\nJ == INSTANCE Inner\nTHEOREM TRUE BY I, J\nUSE I, J!K",
      [
        ["10, col 17 to line 10, col 17", "I"],
        ["11, col 5 to line 11, col 5", "I"],
        ["11, col 8 to line 11, col 10", "J!K"],
      ].map((entry) => ({
        location: `line ${entry[0]} of module M`,
        message: `The operator ${entry[1]} requires 1 arguments.`,
      })),
      [],
    ],
    [
      "arguments to a theorem used as a fact",
      "ASSUME I == 1 = 1\nTHEOREM J == 1 = 1\nTHEOREM TRUE BY I(2), J(1, 2)\nLEMMA TRUE BY I",
      [
        ["I", 18, 20],
        ["J", 24, 29],
      ].map((entry) => ({
        location: `line 4, col ${entry[1]} to line 4, col ${entry[2]} of module M`,
        message: `The operator ${entry[0]} requires 0 arguments.`,
      })),
      [],
    ],
    [
      "an instance named in a DEF clause that a later constant of its name conflicts with",
      "---- MODULE Inner ----\nFoo == 2 = 2\n====\nI(a) == INSTANCE Inner\nCONSTANT I\nTHEOREM TRUE BY DEF I",
      [
        {
          location: "line 6, col 10 to line 6, col 10 of module M",
          message:
            "Multiply-defined symbol 'I': this definition or declaration conflicts \nwith the one at line 5, col 1 to line 5, col 22 of module M.",
        },
      ],
      [],
    ],
    [
      "the definitions of instances that two modules share, warning only for a module with parameters",
      "---- MODULE Inner ----\nFoo == 1\n====\n---- MODULE P ----\nCONSTANT c\nFoo == c\n====\n---- MODULE A ----\nI == INSTANCE Inner\nJ == INSTANCE P WITH c <- 1\n====\n---- MODULE B ----\nI == INSTANCE Inner\nJ == INSTANCE P WITH c <- 1\n====\n---- MODULE C ----\nEXTENDS A, B\n====\n---- MODULE D ----\nK(a) == INSTANCE Inner\n====\nINSTANCE D\nK(a) == INSTANCE Inner\nZ == U",
      [
        {
          location: "line 25, col 6 to line 25, col 6 of module M",
          message: "Unknown operator: `U'.",
        },
      ],
      [
        ["I", 14, 19, 10],
        ["J!Foo", 15, 27, 11],
        ["J", 15, 27, 11],
      ].map((entry) => ({
        location: `line ${entry[1]}, col 1 to line ${entry[1]}, col ${entry[2]} of module M`,
        message: `Warning: the definition of '${entry[0]}' conflicts with \nits definition at line ${entry[3]}, col 1 to line ${entry[3]}, col ${entry[2]} of module M.`,
      })),
    ],
    ...[
      ["a second instance", "INSTANCE L WITH c <- 2", 13, 1, 22, 14],
      ["a proof-step instance", "THEOREM TRUE\n<1> INSTANCE L WITH c <- 2\n<1> QED", 14, 5, 26, 16],
    ].map((entry): [string, string, SanyError[], SanyError[]] => [
      `the definitions that ${entry[0]} imports again, in the order of SANY's symbol table`,
      `---- MODULE L ----\nEXTENDS Naturals\nCONSTANT c\nCop(q) == q\nA == c\nB == c\nD(p) == p\nAXIOM X == c = c\nTHEOREM T == c = c\n====\nINSTANCE L WITH c <- 1\n${entry[1]}\nZ == U`,
      [
        {
          location: `line ${entry[5]}, col 6 to line ${entry[5]}, col 6 of module M`,
          message: "Unknown operator: `U'.",
        },
      ],
      ["Cop", "D", "B", "A", "X", "T"].map((name) => ({
        location: `line ${entry[2]}, col ${entry[3]} to line ${entry[2]}, col ${entry[4]} of module M`,
        message: `Multiple declarations or definitions for symbol ${name}.  \nThis duplicates the one at line 12, col 1 to line 12, col 22 of module M.`,
      })),
    ]),
    [
      "definitions that conflict with what an instance imports, in the order of SANY's symbol table",
      "---- MODULE L ----\nEXTENDS Naturals\nCONSTANT c\nCop(q) == q\nA == c\nB == c\nD(p) == p\nAXIOM X == c = c\nTHEOREM T == c = c\n====\nA(a) == a\nB(a) == a\nD == 1\nCop == 1\nINSTANCE L WITH c <- 1",
      [
        ["Cop", 15, 8],
        ["D", 14, 6],
        ["B", 13, 9],
        ["A", 12, 9],
      ].map((entry) => ({
        location: "line 16, col 1 to line 16, col 22 of module M",
        message: `Multiply-defined symbol '${entry[0]}': this definition or declaration conflicts \nwith the one at line ${entry[1]}, col 1 to line ${entry[1]}, col ${entry[2]} of module M.`,
      })),
      [],
    ],
    [
      "two instances with parameters that copy a theorem, which SANY adds before it sets the copy's arity",
      "---- MODULE L ----\nCONSTANT c\nA == c\nTHEOREM T == c = c\n====\nI(p) == INSTANCE L WITH c <- p\nI(p) == INSTANCE L WITH c <- p\nZ == U",
      [
        {
          location: "line 8, col 1 to line 8, col 30 of module M",
          message:
            "Multiply-defined symbol 'I!T': this definition or declaration conflicts \nwith the one at line 7, col 1 to line 7, col 30 of module M.",
        },
        {
          location: "line 9, col 6 to line 9, col 6 of module M",
          message: "Unknown operator: `U'.",
        },
      ],
      ["I!A", "I"].map((name) => ({
        location: "line 8, col 1 to line 8, col 30 of module M",
        message: `Multiple declarations or definitions for symbol ${name}.  \nThis duplicates the one at line 7, col 1 to line 7, col 30 of module M.`,
      })),
    ],
    [
      "an instance with parameters after one without, whose theorem copy SANY compares with arity 0",
      "---- MODULE L ----\nCONSTANT c\nA == c\nTHEOREM T == c = c\n====\nI == INSTANCE L WITH c <- 1\nI(p) == INSTANCE L WITH c <- p\nZ == U",
      [
        ...["I!A", "I"].map((name) => ({
          location: "line 8, col 1 to line 8, col 30 of module M",
          message: `Multiply-defined symbol '${name}': this definition or declaration conflicts \nwith the one at line 7, col 1 to line 7, col 27 of module M.`,
        })),
        {
          location: "line 9, col 6 to line 9, col 6 of module M",
          message: "Unknown operator: `U'.",
        },
      ],
      [
        {
          location: "line 8, col 1 to line 8, col 30 of module M",
          message:
            "Multiple declarations or definitions for symbol I!T.  \nThis duplicates the one at line 7, col 1 to line 7, col 27 of module M.",
        },
      ],
    ],
    [
      "two proof-step instances with parameters that copy a theorem",
      "---- MODULE L ----\nCONSTANT c\nA == c\nTHEOREM T == c = c\n====\nN == INSTANCE L WITH c <- 1\nTHEOREM TRUE\n<1> I(p) == INSTANCE L WITH c <- p\n<1> I(p) == INSTANCE L WITH c <- p\n<1> QED\nZ == U",
      [
        {
          location: "line 10, col 5 to line 10, col 34 of module M",
          message:
            "Multiply-defined symbol 'I!T': this definition or declaration conflicts \nwith the one at line 9, col 5 to line 9, col 34 of module M.",
        },
        {
          location: "line 12, col 6 to line 12, col 6 of module M",
          message: "Unknown operator: `U'.",
        },
      ],
      ["I!A", "I"].map((name) => ({
        location: "line 10, col 5 to line 10, col 34 of module M",
        message: `Multiple declarations or definitions for symbol ${name}.  \nThis duplicates the one at line 9, col 5 to line 9, col 34 of module M.`,
      })),
    ],
    ...[
      ["two unnamed instances", "INSTANCE L WITH c <- 2", 10, 1, 22, 11],
      [
        "a module-level and a proof-step instance",
        "THEOREM TRUE\n<1> INSTANCE L WITH c <- 2\n<1> QED",
        11,
        5,
        26,
        13,
      ],
    ].map((entry): [string, string, SanyError[], SanyError[]] => [
      `${entry[0]} that copy a theorem from an instance with parameters`,
      `---- MODULE K ----\nTHEOREM T == TRUE\n====\n---- MODULE L ----\nCONSTANT c\nJ(p) == INSTANCE K\n====\nINSTANCE L WITH c <- 1\n${entry[1]}\nZ == U`,
      [
        {
          location: `line ${entry[2]}, col ${entry[3]} to line ${entry[2]}, col ${entry[4]} of module M`,
          message:
            "Multiply-defined symbol 'J!T': this definition or declaration conflicts \nwith the one at line 9, col 1 to line 9, col 22 of module M.",
        },
        {
          location: `line ${entry[5]}, col 6 to line ${entry[5]}, col 6 of module M`,
          message: "Unknown operator: `U'.",
        },
      ],
      [],
    ]),
    [
      "two instances of a module with parameters that defines an instance with parameters",
      "---- MODULE K ----\nTHEOREM T == TRUE\n====\n---- MODULE L ----\nCONSTANT c\nJ(p) == INSTANCE K\n====\nI == INSTANCE L WITH c <- 1\nI == INSTANCE L WITH c <- 2\nZ == U",
      [
        {
          location: "line 10, col 1 to line 10, col 27 of module M",
          message:
            "Multiply-defined symbol 'I!J!T': this definition or declaration conflicts \nwith the one at line 9, col 1 to line 9, col 27 of module M.",
        },
        {
          location: "line 11, col 6 to line 11, col 6 of module M",
          message: "Unknown operator: `U'.",
        },
      ],
      ["I!J", "I"].map((name) => ({
        location: "line 10, col 1 to line 10, col 27 of module M",
        message: `Multiple declarations or definitions for symbol ${name}.  \nThis duplicates the one at line 9, col 1 to line 9, col 27 of module M.`,
      })),
    ],
    [
      "two instances of a module without parameters that defines an instance with parameters",
      "---- MODULE K ----\nTHEOREM T == TRUE\n====\n---- MODULE L ----\nJ(p) == INSTANCE K\n====\nI == INSTANCE L\nI == INSTANCE L\nZ == U",
      [
        {
          location: "line 9, col 1 to line 9, col 15 of module M",
          message:
            "Multiply-defined symbol 'I!J!T': this definition or declaration conflicts \nwith the one at line 8, col 1 to line 8, col 15 of module M.",
        },
        {
          location: "line 10, col 6 to line 10, col 6 of module M",
          message: "Unknown operator: `U'.",
        },
      ],
      [
        {
          location: "line 9, col 1 to line 9, col 15 of module M",
          message:
            "Multiple declarations or definitions for symbol I.  \nThis duplicates the one at line 8, col 1 to line 8, col 15 of module M.",
        },
      ],
    ],
    [
      "the definitions that a second LET instance imports again, citing the first instance",
      "---- MODULE L ----\nCONSTANT c\nA == c\nTHEOREM T == c = c\n====\nN == INSTANCE L WITH c <- 1\nF == LET I == INSTANCE L WITH c <- 1\n         I == INSTANCE L WITH c <- 2\n     IN 1\nZ == U",
      [
        {
          location: "line 11, col 6 to line 11, col 6 of module M",
          message: "Unknown operator: `U'.",
        },
      ],
      ["I!A", "I!T", "I"].map((name) => ({
        location: "line 9, col 10 to line 9, col 36 of module M",
        message: `Multiple declarations or definitions for symbol ${name}.  \nThis duplicates the one at line 8, col 10 to line 8, col 36 of module M.`,
      })),
    ],
    [
      "a LET instance with parameters whose copies conflict with an earlier LET instance's",
      "---- MODULE Inner ----\nFoo == 2 = 2\nBar(b) == b = 3\nTHEOREM T == 1 = 1\n====\nN == INSTANCE Inner\nF == LET I == INSTANCE Inner\n         G == I!Foo\n         I(a) == INSTANCE Inner\n     IN G",
      [
        {
          location: "line 10, col 10 to line 10, col 31 of module M",
          message:
            "Multiply-defined symbol 'I!Bar': this definition or declaration conflicts \nwith the one at line 8, col 10 to line 8, col 28 of module M.",
        },
        {
          location: "line 10, col 10 to line 10, col 31 of module M",
          message:
            "Multiply-defined symbol 'I!Foo': this definition or declaration conflicts \nwith the one at line 8, col 10 to line 8, col 28 of module M.",
        },
        {
          location: "line 10, col 10 to line 10, col 31 of module M",
          message:
            "Multiply-defined symbol 'I': this definition or declaration conflicts \nwith the one at line 8, col 10 to line 8, col 28 of module M.",
        },
      ],
      [],
    ],
    [
      "selections of an instance whose name LET and DEFINE definitions take again",
      "---- MODULE Inner ----\nFoo == 2 = 2\nBar(b) == b = 3\n====\nI == INSTANCE Inner\nF == LET I(a) == a = 1 IN I!Foo\nG == LET J == INSTANCE Inner\n         H == J!Bar(3)\n         J[a \\in {1}] == a = 1\n     IN H\nTHEOREM TRUE\n<1> DEFINE I(a) == a = 1\n<1> QED BY I!Foo",
      [
        {
          location: "line 7, col 10 to line 7, col 22 of module M",
          message: "Operator I already defined or declared.",
        },
        {
          location: "line 7, col 10 to line 7, col 22 of module M",
          message:
            "Multiply-defined symbol 'I': this definition or declaration conflicts \nwith the one at line 6, col 1 to line 6, col 19 of module M.",
        },
        {
          location: "line 10, col 10 to line 10, col 30 of module M",
          message: "Function name `J' already defined or declared.",
        },
        {
          location: "line 13, col 12 to line 13, col 24 of module M",
          message: "Operator I already defined or declared.",
        },
        {
          location: "line 13, col 12 to line 13, col 24 of module M",
          message:
            "Multiply-defined symbol 'I': this definition or declaration conflicts \nwith the one at line 6, col 1 to line 6, col 19 of module M.",
        },
      ],
      [],
    ],
    [
      "selections past a definition whose name LET and proof-step instances take again",
      "---- MODULE K ----\nBaz == 1 = 1\n====\n---- MODULE Inner ----\nCONSTANT c\nJ(p) == INSTANCE K\n====\nN == INSTANCE Inner WITH c <- 1\nI == 1 = 1\nF == LET I(a) == INSTANCE Inner WITH c <- a IN I!J(1)!Baz\nTHEOREM TRUE\n<1> I == INSTANCE Inner WITH c <- 1\n<1> QED BY I!J!Baz",
      [
        {
          location: "line 11, col 10 to line 11, col 43 of module M",
          message:
            "Multiply-defined symbol 'I': this definition or declaration conflicts \nwith the one at line 10, col 1 to line 10, col 10 of module M.",
        },
        {
          location: "line 11, col 50 to line 11, col 50 of module M",
          message: "Cannot find label `J'.",
        },
        {
          location: "line 13, col 5 to line 13, col 35 of module M",
          message:
            "Multiply-defined symbol 'I': this definition or declaration conflicts \nwith the one at line 10, col 1 to line 10, col 10 of module M.",
        },
        {
          location: "line 14, col 14 to line 14, col 14 of module M",
          message: "Cannot find label `J'.",
        },
      ],
      [],
    ],
    [
      "selections of names that LET and proof-step instances do not define",
      "---- MODULE Inner ----\nFoo == 2 = 2\nTHEOREM T == t :: 1 = 1\n====\nN == INSTANCE Inner\nF == LET I == INSTANCE Inner IN I!Nope\nG == LET I == INSTANCE Inner IN I!T!t\nTHEOREM TRUE\n<1> I == INSTANCE Inner\n<1>1. I!T!t\n  OBVIOUS\n<1> QED BY I!J!Baz",
      [
        {
          location: "line 7, col 33 to line 7, col 38 of module M",
          message: "Unknown operator: `I!Nope'.",
        },
        {
          location: "line 13, col 12 to line 13, col 18 of module M",
          message: "Unknown operator: `I!J!Baz'.",
        },
      ],
      [],
    ],
    [
      "selections past a LET or DEFINE definition of a name that a parameter, bound variable, NEW, TAKE or SUFFICES takes",
      "F(a) == LET a(b) == l :: b = 1 IN a!l(2)\nG == \\A a \\in {1} : LET a(b) == l :: b = 1 IN a!l(2)\nTHEOREM ASSUME NEW a PROVE LET a(b) == l :: b = 1 IN a!l(2)\nTHEOREM TRUE\n<1> TAKE a \\in {1}\n<1> DEFINE a(b) == l :: b = 1\n<1>1. a!l(2)\n  OBVIOUS\n<1> QED\nTHEOREM TRUE\n<1> SUFFICES ASSUME NEW a PROVE TRUE\n  OBVIOUS\n<1> DEFINE a(b) == l :: b = 1\n<1>2. a!l(2)\n  OBVIOUS\n<1> QED",
      [
        ["line 2, col 13 to line 2, col 30", "line 2, col 3 to line 2, col 3", "line 2, col 35"],
        ["line 3, col 25 to line 3, col 42", "line 3, col 9 to line 3, col 9", "line 3, col 47"],
        ["line 4, col 32 to line 4, col 49", "line 4, col 20 to line 4, col 20", "line 4, col 54"],
        ["line 7, col 12 to line 7, col 29", "line 6, col 10 to line 6, col 10", "line 8, col 7"],
        [
          "line 14, col 12 to line 14, col 29",
          "line 12, col 25 to line 12, col 25",
          "line 15, col 7",
        ],
      ].flatMap((entry) => [
        {
          location: `${entry[0]} of module M`,
          message: "Operator a already defined or declared.",
        },
        {
          location: `${entry[0]} of module M`,
          message: `Multiply-defined symbol 'a': this definition or declaration conflicts \nwith the one at ${entry[1]} of module M.`,
        },
        {
          location: `${entry[2]} to ${entry[2]} of module M`,
          message: "Cannot take subexpression of `a'.",
        },
      ]),
      [],
    ],
    [
      "two LET instances with parameters that copy a theorem",
      "---- MODULE L ----\nCONSTANT c\nA == c\nTHEOREM T == c = c\n====\nN == INSTANCE L WITH c <- 1\nF == LET I(p) == INSTANCE L WITH c <- p\n         I(p) == INSTANCE L WITH c <- p\n     IN 1\nZ == U",
      [
        {
          location: "line 9, col 10 to line 9, col 39 of module M",
          message:
            "Multiply-defined symbol 'I!T': this definition or declaration conflicts \nwith the one at line 8, col 10 to line 8, col 39 of module M.",
        },
        {
          location: "line 11, col 6 to line 11, col 6 of module M",
          message: "Unknown operator: `U'.",
        },
      ],
      ["I!A", "I"].map((name) => ({
        location: "line 9, col 10 to line 9, col 39 of module M",
        message: `Multiple declarations or definitions for symbol ${name}.  \nThis duplicates the one at line 8, col 10 to line 8, col 39 of module M.`,
      })),
    ],
    [
      "two unnamed instances of modules without parameters that reuse a theorem from an instance with parameters",
      "---- MODULE K ----\nTHEOREM T == TRUE\n====\n---- MODULE L ----\nJ(p) == INSTANCE K\n====\n---- MODULE L2 ----\nJ(p) == INSTANCE K\n====\nINSTANCE L\nINSTANCE L2\nZ == U",
      [
        {
          location: "line 13, col 6 to line 13, col 6 of module M",
          message: "Unknown operator: `U'.",
        },
      ],
      [],
    ],
    [
      "facts, DEF entries and steps that select through an instance whose name a CONSTANT or NEW took",
      "---- MODULE Inner ----\nCONSTANT c\nFoo == l :: c = 1\nTHEOREM T == c = c\n====\nCONSTANT I\nI == INSTANCE Inner WITH c <- 1\nTHEOREM TRUE\n  BY I!T\nTHEOREM TRUE\n  BY DEF I!Foo\nHIDE I!Foo\nTHEOREM ASSUME NEW J PROVE TRUE\n<1> J == INSTANCE Inner WITH c <- 1\n<1>1. J!Foo\n  OBVIOUS\n<1> QED",
      [
        {
          location: "line 8, col 1 to line 8, col 31 of module M",
          message:
            "Multiply-defined symbol 'I': this definition or declaration conflicts \nwith the one at line 7, col 10 to line 7, col 10 of module M.",
        },
        {
          location: "line 10, col 6 to line 10, col 6 of module M",
          message: "Cannot take subexpression of `I'.",
        },
        {
          location: "line 12, col 10 to line 12, col 10 of module M",
          message: "Cannot take subexpression of `I'.",
        },
        {
          location: "line 12, col 10 to line 12, col 14 of module M",
          message: "DEF clause entry should describe a defined operator.",
        },
        { location: "line 12, col 3 to line 12, col 14 of module M", message: "Empty BY" },
        {
          location: "line 13, col 6 to line 13, col 6 of module M",
          message: "Cannot take subexpression of `I'.",
        },
        {
          location: "In module --TLA+ BUILTINS--",
          message:
            "The only expression allowed as a fact in a HIDE is \nthe name of a theorem, assumption, or step.",
        },
        {
          location: "line 15, col 5 to line 15, col 35 of module M",
          message:
            "Multiply-defined symbol 'J': this definition or declaration conflicts \nwith the one at line 14, col 20 to line 14, col 20 of module M.",
        },
        {
          location: "line 16, col 7 to line 16, col 7 of module M",
          message: "Cannot take subexpression of `J'.",
        },
      ],
      [],
    ],
    [
      "selections through an instance whose name a RECURSIVE declaration took",
      "---- MODULE Inner ----\nCONSTANT c\nFoo == l :: c = 1\nTHEOREM T == c = c\n====\nRECURSIVE R(_)\nR == INSTANCE Inner WITH c <- 1\nF == R!Foo\nUSE R!T\nUSE DEF R!Foo",
      [
        {
          location: "line 8, col 1 to line 8, col 31 of module M",
          message:
            "Multiply-defined symbol 'R': this definition or declaration conflicts \nwith the one at line 7, col 11 to line 7, col 14 of module M.",
        },
        {
          location: "line 9, col 6 to line 9, col 10 of module M",
          message: "The operator R requires 1 arguments.",
        },
        {
          location: "line 10, col 1 to line 10, col 7 of module M",
          message: "A USE or HIDE may not appear within a recursive definition section.",
        },
        {
          location: "line 10, col 5 to line 10, col 7 of module M",
          message: "The operator R requires 1 arguments.",
        },
        {
          location: "line 11, col 1 to line 11, col 13 of module M",
          message: "A USE or HIDE may not appear within a recursive definition section.",
        },
        {
          location: "line 11, col 9 to line 11, col 9 of module M",
          message: "Subexpression of  `R' used inside the operator's definition.",
        },
        {
          location: "line 11, col 9 to line 11, col 13 of module M",
          message: "DEF clause entry should describe a defined operator.",
        },
        {
          location: "line 11, col 1 to line 11, col 13 of module M",
          message: "Empty USE or HIDE statement.",
        },
        {
          location: "line 12, col 1 to line 12, col 10 of module M",
          message: "A VARIABLE declaration may not appear within a recursive definition section.",
        },
        {
          location: "line 7, col 11 to line 7, col 14 of module M",
          message: "Symbol R declared in RECURSIVE statement but not defined.",
        },
      ],
      [],
    ],
    [
      "facts, DEF entries and steps that select through an instance whose name a definition or theorem took",
      "---- MODULE Inner ----\nCONSTANT c\nFoo == l :: c = 1\nTHEOREM T == c = c\n====\nD == 1 = 1\nD == INSTANCE Inner WITH c <- 1\nTHEOREM G == ASSUME NEW q PROVE q = q\nG == INSTANCE Inner WITH c <- 1\nTHEOREM TRUE\n  BY D!T\nTHEOREM TRUE\n  BY DEF D!Foo\nTHEOREM TRUE\n<1>1. G!Foo!1\n  OBVIOUS\n<1> QED",
      [
        {
          location: "line 8, col 1 to line 8, col 31 of module M",
          message:
            "Multiply-defined symbol 'D': this definition or declaration conflicts \nwith the one at line 7, col 1 to line 7, col 10 of module M.",
        },
        {
          location: "line 10, col 1 to line 10, col 31 of module M",
          message:
            "Multiply-defined symbol 'G': this definition or declaration conflicts \nwith the one at line 9, col 1 to line 9, col 37 of module M.",
        },
        {
          location: "line 12, col 8 to line 12, col 8 of module M",
          message: "Cannot find label `T'.",
        },
        {
          location: "line 14, col 12 to line 14, col 14 of module M",
          message: "Cannot find label `Foo'.",
        },
        {
          location: "line 14, col 10 to line 14, col 14 of module M",
          message: "DEF clause entry should describe a defined operator.",
        },
        { location: "line 14, col 3 to line 14, col 14 of module M", message: "Empty BY" },
        {
          location: "line 16, col 9 to line 16, col 11 of module M",
          message: "Cannot find label `Foo'.",
        },
      ],
      [],
    ],
    [
      "facts and steps that pass arguments to a theorem they select from",
      "---- MODULE Inner ----\nCONSTANT c\nTHEOREM U == ASSUME NEW z PROVE z = c\n====\nK == INSTANCE Inner WITH c <- 1\nTHEOREM T == ASSUME NEW q PROVE q = q\nTHEOREM TRUE\n  BY T(1)!1\nUSE K!U(1)!1\nTHEOREM TRUE\n<1>1. T(1, 2)!<<\n  OBVIOUS\n<1> QED",
      [
        ["line 9, col 7 to line 9, col 9", "T"],
        ["line 10, col 8 to line 10, col 10", "K!U"],
        ["line 12, col 8 to line 12, col 13", "T"],
      ].map((entry) => ({
        location: `${entry[0]} of module M`,
        message: `The operator ${entry[1]} requires 0 arguments.`,
      })),
      [],
    ],
    [
      "a step that passes an instance's theorem copy more arguments than the instance's",
      "---- MODULE Inner ----\nCONSTANT c\nTHEOREM U == ASSUME NEW z PROVE z = c\n====\nJ(p) == INSTANCE Inner WITH c <- p\nTHEOREM TRUE\n<1>1. J(1)!U(2)!1\n  OBVIOUS\n<1> QED",
      [
        {
          location: "line 8, col 13 to line 8, col 15 of module M",
          message: "The operator J!U requires 0 arguments.",
        },
      ],
      [],
    ],
    [
      "HIDE facts that pass an instance the wrong number of arguments",
      "---- MODULE Inner ----\nCONSTANT c\nTHEOREM U == ASSUME NEW z PROVE z = c\nTHEOREM V == c = c\n====\nJ(p) == INSTANCE Inner WITH c <- p\nK == INSTANCE Inner WITH c <- 1\nHIDE J!U!1\nHIDE K(1)!U!1\nHIDE J!V\nHIDE J(1, 2)!V",
      [
        {
          location: "line 9, col 6 to line 9, col 10 of module M",
          message: "The operator J requires 1 arguments.",
        },
        {
          location: "In module --TLA+ BUILTINS--",
          message:
            "The only expression allowed as a fact in a HIDE is \nthe name of a theorem, assumption, or step.",
        },
        {
          location: "line 10, col 7 to line 10, col 9 of module M",
          message: "The operator K requires 0 arguments.",
        },
        {
          location: "line 11, col 6 to line 11, col 8 of module M",
          message: "The operator J requires 1 arguments.",
        },
        {
          location: "line 12, col 7 to line 12, col 12 of module M",
          message: "The operator J requires 1 arguments.",
        },
      ],
      [],
    ],
    [
      "a step and a fact that select through an instance that keeps its name from a later theorem",
      "---- MODULE Inner ----\nCONSTANT c\nFoo == l :: c = 1\nTHEOREM T == c = c\n====\nG == INSTANCE Inner WITH c <- 1\nTHEOREM G == ASSUME NEW q PROVE q = q\nTHEOREM TRUE\n<1>1. G!Foo!3\n  OBVIOUS\n<1> QED\nTHEOREM TRUE\n  BY G!Foo!l!3",
      [
        {
          location: "line 8, col 1 to line 8, col 37 of module M",
          message:
            "Multiply-defined symbol 'G': this definition or declaration conflicts \nwith the one at line 7, col 1 to line 7, col 31 of module M.",
        },
        ...["line 10, col 13", "line 14, col 14"].map((start) => ({
          location: `${start} to ${start} of module M`,
          message: "Nonexistent operand specified by `argument selector 3'.",
        })),
      ],
      [],
    ],
    [
      "a proof's DEFINE of an operator that a RECURSIVE declaration and its definition name",
      "RECURSIVE X(_)\nX(p) == p\nTHEOREM TRUE\n<1> DEFINE X == 1\n<1>2. QED\n  OBVIOUS",
      [
        {
          location: "line 5, col 12 to line 5, col 17 of module M",
          message: "Operator X already defined or declared.",
        },
        {
          location: "line 5, col 12 to line 5, col 17 of module M",
          message:
            "Multiply-defined symbol 'X': this definition or declaration conflicts \nwith the one at line 3, col 1 to line 3, col 9 of module M.",
        },
      ],
      [],
    ],
    [
      "a proof step's definition of an operator that a RECURSIVE declaration and its definition name",
      "RECURSIVE X(_)\nX(p) == p\nTHEOREM TRUE\n<1> X(q) == q\n<1>2. QED\n  OBVIOUS",
      [
        {
          location: "line 5, col 5 to line 5, col 13 of module M",
          message: "Operator X already defined or declared.",
        },
      ],
      [
        {
          location: "line 5, col 5 to line 5, col 13 of module M",
          message:
            "Multiple declarations or definitions for symbol X.  \nThis duplicates the one at line 3, col 1 to line 3, col 9 of module M.",
        },
      ],
    ],
    [
      "a proof's DEFINE of an operator that only a RECURSIVE declaration names, with another arity",
      "RECURSIVE X(_)\nTHEOREM TRUE\n<1> DEFINE X == 1\n<1>2. QED\n  OBVIOUS",
      [
        {
          location: "line 3, col 1 to line 6, col 9 of module M",
          message: "A THEOREM may not appear within a recursive definition section.",
        },
        {
          location: "line 4, col 12 to line 4, col 17 of module M",
          message: "Definition of X has different arity than its RECURSIVE declaration.",
        },
      ],
      [],
    ],
    [
      "a module definition of an operator that a nested proof step's definition completed for a RECURSIVE declaration",
      "RECURSIVE X(_)\nTHEOREM TRUE\n<1>1. TRUE\n  <2> X(a) == a\n  <2>2. QED\n    OBVIOUS\n<1>2. QED\n  OBVIOUS\nX(p) == p",
      [
        {
          location: "line 3, col 1 to line 9, col 9 of module M",
          message: "A THEOREM may not appear within a recursive definition section.",
        },
        {
          location: "line 10, col 1 to line 10, col 9 of module M",
          message: "Operator X already defined or declared.",
        },
      ],
      [
        {
          location: "line 10, col 1 to line 10, col 9 of module M",
          message:
            "Multiple declarations or definitions for symbol X.  \nThis duplicates the one at line 5, col 7 to line 5, col 15 of module M.",
        },
      ],
    ],
    [
      "a proof's DEFINE of a function that a RECURSIVE declaration with parameters names",
      "RECURSIVE X(_)\nTHEOREM TRUE\n<1> DEFINE X[a \\in {1}] == 1\n<1>2. QED\n  OBVIOUS",
      [
        {
          location: "line 3, col 1 to line 6, col 9 of module M",
          message: "A THEOREM may not appear within a recursive definition section.",
        },
        {
          location: "line 4, col 12 to line 4, col 28 of module M",
          message: "Function X has operator arguments in its RECURSIVE declaration.",
        },
        {
          location: "line 7, col 1 to line 7, col 10 of module M",
          message: "A VARIABLE declaration may not appear within a recursive definition section.",
        },
        {
          location: "line 2, col 11 to line 2, col 14 of module M",
          message: "Symbol X declared in RECURSIVE statement but not defined.",
        },
      ],
      [],
    ],
  ])("rejects %s like SANY", async (_title, source, errors, warnings) => {
    await expect(checkNames(source)).rejects.toMatchObject({ sany: { errors, warnings } });
  });

  it("ends a line at a lone CR like SANY", async () => {
    await expect(
      check({
        source: "---- MODULE M ----\r\nVARIABLE x\rA == y\nB == z\r\nC == w\r====\n",
        config: "",
      }),
    ).rejects.toMatchObject({
      sany: {
        errors: ["y", "z", "w"].map((name, index) => ({
          location: `line ${index + 3}, col 6 to line ${index + 3}, col 6 of module M`,
          message: `Unknown operator: \`${name}'.`,
        })),
      },
    });
  });

  it.each([
    [
      "a definition before an instance that imports it",
      "Nat == 1\nINSTANCE Naturals",
      "*** Warnings: 1\n\nline 14, col 1 to line 14, col 16 of module Naturals\n\nMultiple declarations or definitions for symbol Nat.  \nThis duplicates the one at line 2, col 1 to line 2, col 8 of module M.\n\n\n",
    ],
    [
      "a named instance defined twice",
      "J == INSTANCE Naturals\nJ == INSTANCE Naturals",
      "*** Warnings: 1\n\nline 3, col 1 to line 3, col 22 of module M\n\nMultiple declarations or definitions for symbol J.  \nThis duplicates the one at line 2, col 1 to line 2, col 22 of module M.\n\n\n",
    ],
    [
      "an assumption named twice",
      "ASSUME A == TRUE\nASSUME A == TRUE",
      "*** Warnings: 1\n\nline 3, col 1 to line 3, col 16 of module M\n\nMultiple declarations or definitions for symbol A.  \nThis duplicates the one at line 2, col 1 to line 2, col 16 of module M.\n\n\n",
    ],
    [
      "a definition of two extended modules",
      "---- MODULE A ----\nFoo == 1\n====\n---- MODULE B ----\nFoo(a) == 2\n====\n---- MODULE C ----\nEXTENDS A, B\nF == Foo\n====\nI == INSTANCE C",
      "*** Warnings: 1\n\nline 6, col 1 to line 6, col 11 of module M\n\nWarning: the definition of 'Foo' conflicts with \nits definition at line 3, col 1 to line 3, col 8 of module M.\n\n\n",
    ],
    [
      "a definition an instance copies from an extended module with parameters",
      "---- MODULE P ----\nVARIABLE sv\nShared == 0\n====\n---- MODULE In1 ----\nEXTENDS P\n====\n---- MODULE Q ----\nEXTENDS P\nINSTANCE In1\n====",
      "*** Warnings: 1\n\nline 11, col 1 to line 11, col 12 of module M\n\nMultiple declarations or definitions for symbol Shared.  \nThis duplicates the one at line 4, col 1 to line 4, col 11 of module M.\n\n\n",
    ],
    [
      "two NEW symbols with one name",
      "THEOREM ASSUME NEW a, NEW a PROVE TRUE",
      "*** Warnings: 1\n\nline 2, col 27 to line 2, col 27 of module M\n\nMultiple declarations or definitions for symbol a.  \nThis duplicates the one at line 2, col 20 to line 2, col 20 of module M.\n\n\n",
    ],
    [
      "two assertions with one step number",
      "THEOREM TRUE\n<1>3. TRUE\n<1>3. CASE TRUE\n<1> QED",
      "*** Warnings: 1\n\nline 4, col 1 to line 4, col 5 of module M\n\nMultiple declarations or definitions for symbol <1>3.  \nThis duplicates the one at line 3, col 1 to line 3, col 5 of module M.\n\n\n",
    ],
    [
      "a variable and a constant of two extended modules",
      "---- MODULE A ----\nVARIABLE Baz\n====\n---- MODULE B ----\nCONSTANT Baz\n====\n---- MODULE C ----\nEXTENDS A, B\nF == Baz\n====",
      "*** Warnings: 1\n\nline 6, col 10 to line 6, col 12 of module M\n\nWarning: the declaration of 'Baz' conflicts with \nits declaration at line 3, col 10 to line 3, col 12 of module M.\n\n\n",
    ],
    [
      "a definition a later LOCAL INSTANCE imports, at the instance",
      "---- MODULE Base ----\nFoo == 1\n====\nFoo == 2\nLOCAL INSTANCE Base",
      "*** Warnings: 1\n\nline 6, col 1 to line 6, col 19 of module M\n\nMultiple declarations or definitions for symbol Foo.  \nThis duplicates the one at line 5, col 1 to line 5, col 8 of module M.\n\n\n",
    ],
    [
      "a definition imported by two LOCAL INSTANCEs as one definition",
      "---- MODULE Base ----\nFoo == 1\n====\nLOCAL INSTANCE Base\nLOCAL INSTANCE Base\nINSTANCE Base",
      undefined,
    ],
  ])("warns of %s like SANY", async (_title, source, warnings) => {
    const printed: string[] = [];
    const result = await check({
      source: `---- MODULE M ----\n${source}\nVARIABLE x\nInit == x = 0\nNext == x' = x\n====`,
      config: "INIT Init\nNEXT Next",
      onPrint: (text) => printed.push(text),
    });
    expect([result.status, printed[0]]).toEqual(["success", warnings]);
  });

  it("assigns a constant that a module declares again after EXTENDS like TLC", async () => {
    const printed: string[] = [];
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS A\nCONSTANT N\nVARIABLE x\nInit == x = N\nNext == x' = x\n====",
      config: "CONSTANT N = 1\nINIT Init\nNEXT Next",
      loadModule: (name) => (name === "A" ? "---- MODULE A ----\nCONSTANT N\n====" : undefined),
      onPrint: (text) => printed.push(text),
    });
    expect([result.status, printed[0]]).toEqual([
      "success",
      "*** Warnings: 1\n\nline 3, col 10 to line 3, col 10 of module M\n\nMultiple declarations or definitions for symbol N.  \nThis duplicates the one at line 2, col 10 to line 2, col 10 of module A.\n\n\n",
    ]);
  });

  it("reports RECURSIVE declarations it never defines like SANY", async () => {
    await expect(
      check({
        source:
          "---- MODULE M ----\nVARIABLE x\nInit == x = 0\nNext == x' = x\nRECURSIVE F(_), F(_)\n====",
        config: "INIT Init\nNEXT Next",
      }),
    ).rejects.toMatchObject({
      sany: {
        errors: [
          {
            location: "line 5, col 11 to line 5, col 14 of module M",
            message: "Symbol F declared in RECURSIVE statement but not defined.",
          },
          {
            location: "line 5, col 17 to line 5, col 20 of module M",
            message: "Symbol F declared in RECURSIVE statement but not defined.",
          },
        ],
        warnings: [
          {
            location: "line 5, col 17 to line 5, col 20 of module M",
            message:
              "Multiple declarations or definitions for symbol F.  \nThis duplicates the one at line 5, col 11 to line 5, col 14 of module M.",
          },
        ],
      },
    });
  });

  it("reports a LET RECURSIVE declaration after the definition like SANY", async () => {
    await expect(
      checkNames("G == LET H == 1\n         RECURSIVE H, K\n     IN H"),
    ).rejects.toMatchObject({
      sany: {
        errors: [
          {
            location: "line 3, col 20 to line 3, col 20 of module M",
            message: "Symbol H declared in RECURSIVE statement but not defined.",
          },
          {
            location: "line 3, col 23 to line 3, col 23 of module M",
            message: "Symbol K declared in RECURSIVE statement but not defined.",
          },
        ],
        warnings: [
          {
            location: "line 3, col 20 to line 3, col 20 of module M",
            message:
              "Multiple declarations or definitions for symbol H.  \nThis duplicates the one at line 2, col 10 to line 2, col 15 of module M.",
          },
        ],
      },
    });
  });

  it("resolves a name that RECURSIVE declares but nothing defines like SANY", async () => {
    await expect(
      checkNames("RECURSIVE F(_)\nG == F\nH == LET F(a) == 1 IN F(1)"),
    ).rejects.toMatchObject({
      sany: {
        errors: [
          {
            location: "line 3, col 6 to line 3, col 6 of module M",
            message: "The operator F requires 1 arguments.",
          },
          {
            location: "line 4, col 10 to line 4, col 18 of module M",
            message: "Recursive operator F defined at wrong LET/IN level.",
          },
          {
            location: "line 5, col 1 to line 5, col 10 of module M",
            message: "A VARIABLE declaration may not appear within a recursive definition section.",
          },
          {
            location: "line 2, col 11 to line 2, col 14 of module M",
            message: "Symbol F declared in RECURSIVE statement but not defined.",
          },
        ],
        warnings: [
          {
            location: "line 4, col 10 to line 4, col 18 of module M",
            message:
              "Multiple declarations or definitions for symbol F.  \nThis duplicates the one at line 2, col 11 to line 2, col 14 of module M.",
          },
        ],
      },
    });
  });

  describe("an instance that substitutes a RECURSIVE operator before its definition", () => {
    const MODULES = new Map([
      ["A", "CONSTANT C\nD == C"],
      ["B", "RECURSIVE F\nCONSTANT F\nF == 1\nG == F"],
      ["H", "EXTENDS Naturals\nCONSTANT K(_)\nE == K(2)"],
    ]);
    const checkRecursive = (source: string) =>
      check({
        source: `---- MODULE M ----\nEXTENDS Naturals\n${source}\nVARIABLE x\nInit == x = 0\nNext == x' = x\n====`,
        config: "INIT Init\nNEXT Next",
        loadModule: (name) => {
          const module = MODULES.get(name);
          return module && `---- MODULE ${name} ----\n${module}\n====`;
        },
      });

    it.each([
      ["explicitly", "RECURSIVE F\nI == INSTANCE A WITH C <- F\nF == 1\nASSUME I!D = 1"],
      ["implicitly", "RECURSIVE C\nI == INSTANCE A\nC == 1\nASSUME I!D = 1"],
      [
        "for an operator constant",
        "RECURSIVE F(_)\nI == INSTANCE H WITH K <- F\nF(n) == n + 1\nASSUME I!E = 3",
      ],
      ["in an unnamed instance", "RECURSIVE F\nINSTANCE A WITH C <- F\nF == 1\nASSUME D = 1"],
      [
        "in an instance with parameters",
        "RECURSIVE F(_)\nI(n) == INSTANCE A WITH C <- F(n)\nF(n) == n\nASSUME I(1)!D = 1",
      ],
    ])("substitutes the operator %s like SANY", async (_title, source) => {
      expect((await checkRecursive(source)).status).toBe("success");
    });

    it.each<[string, string, [string, string][]]>([
      [
        "an operator nothing defines",
        "RECURSIVE F\nI == INSTANCE A WITH C <- F",
        [
          [
            "line 5, col 1 to line 5, col 10 of module M",
            "A VARIABLE declaration may not appear within a recursive definition section.",
          ],
          [
            "line 3, col 11 to line 3, col 11 of module M",
            "Symbol F declared in RECURSIVE statement but not defined.",
          ],
        ],
      ],
      [
        "a module that declares a constant named like the operator",
        "N == INSTANCE B\nZ == N!G",
        [
          [
            "line 3, col 1 to line 3, col 10 of module B",
            "A declaration may not appear within a recursive definition section.",
          ],
          [
            "line 3, col 10 to line 3, col 10 of module B",
            "Multiply-defined symbol 'F': this definition or declaration conflicts \nwith the one at line 2, col 11 to line 2, col 11 of module B.",
          ],
        ],
      ],
    ])("reports only SANY's errors for %s", async (_title, source, errors) => {
      await expect(checkRecursive(source)).rejects.toMatchObject({
        sany: { errors: errors.map((error) => ({ location: error[0], message: error[1] })) },
      });
    });
  });

  it("reports a USE or HIDE with only its keyword twice, like SANY", async () => {
    await expect(
      check({
        source: "---- MODULE M ----\nUSE\nTHEOREM TRUE\n<1>1. HIDE\n<1>2. USE ONLY\n<1> QED\n====",
        config: "",
      }),
    ).rejects.toThrow(
      createSanyError(
        [
          ["line 2, col 1 to line 2, col 3", "Empty BY, USE, or HIDE"],
          ["line 2, col 1 to line 2, col 3", "Empty USE or HIDE statement."],
          ["line 4, col 7 to line 4, col 10", "Empty BY, USE, or HIDE"],
          ["line 4, col 7 to line 4, col 10", "Empty USE or HIDE statement."],
          ["line 5, col 7 to line 5, col 14", "Empty USE or HIDE statement."],
        ].map((entry) => ({ location: `${entry[0]} of module M`, message: entry[1] })),
      ),
    );
  });

  it("accepts facts that apply an operator symbol as SANY does", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Naturals\na \\prec b == a < b\nTHEOREM TRUE\n<1>1. USE +(1, 2) = 3, \\prec(1, 2)\n<1>2. QED BY =(1, 1) DEF +\n====",
      config: "",
    });
    expect(result.status).toBe("success");
  });

  it("reports operator symbols used as operands of a fact like SANY", async () => {
    await expect(
      check({
        source: "---- MODULE M ----\nEXTENDS Naturals\nUSE + = 1, ## = 2\nHIDE <, ##\n====",
        config: "",
      }),
    ).rejects.toThrow(
      createSanyError([
        {
          location: "line 3, col 5 to line 3, col 5 of module M",
          message: "The operator + requires 2 arguments.",
        },
        {
          location: "line 3, col 12 to line 3, col 13 of module M",
          message: "Unknown operator: `##'.",
        },
        {
          location: "line 4, col 6 to line 4, col 6 of module M",
          message: "The operator < requires 2 arguments.",
        },
        {
          location: "line 4, col 9 to line 4, col 10 of module M",
          message: "Unknown operator: `##'.",
        },
        {
          location: "In module --TLA+ BUILTINS--",
          message:
            "The only expression allowed as a fact in a HIDE is \nthe name of a theorem, assumption, or step.",
        },
      ]),
    );
  });

  it("reports an operator symbol applied in a DEF clause like SANY", async () => {
    await expect(
      check({
        source: "---- MODULE M ----\nEXTENDS Naturals\nTHEOREM TRUE\n  BY DEF +(1, 2)\n====",
        config: "",
      }),
    ).rejects.toThrow(
      createSanyError(
        [
          ["line 4, col 10 to line 4, col 16", "Was expecting a GeneralId."],
          ["line 4, col 11 to line 4, col 16", "Selector `!(...)' should not have argument(s)."],
          [
            "line 4, col 10 to line 4, col 16",
            "DEF clause entry should describe a defined operator.",
          ],
          ["line 4, col 3 to line 4, col 16", "Empty BY"],
        ].map((entry) => ({ location: `${entry[0]} of module M`, message: entry[1] })),
      ),
    );
  });

  it("reports an @ in a DEF clause like SANY", async () => {
    await expect(
      check({
        source:
          "---- MODULE M ----\nCONSTANT a\nUSE DEF a, @\nTHEOREM TRUE\n  BY DEF (@)\nTHEOREM TRUE\n  BY DEF @ = a\n====",
        config: "",
      }),
    ).rejects.toThrow(
      createSanyError(
        [
          [
            "line 3, col 9 to line 3, col 9",
            "DEF clause entry should describe a defined operator.",
          ],
          ["line 3, col 12 to line 3, col 12", "Unknown operator: `@'."],
          [
            "line 3, col 12 to line 3, col 12",
            "DEF clause entry should describe a defined operator.",
          ],
          ["line 3, col 1 to line 3, col 12", "Empty USE or HIDE statement."],
          ["line 5, col 11 to line 5, col 11", "Unexpected token found."],
          ["line 5, col 11 to line 5, col 11", "Need name or step number here, not `N_GeneralId'."],
          [
            "line 5, col 10 to line 5, col 12",
            "DEF clause entry should describe a defined operator.",
          ],
          ["line 5, col 3 to line 5, col 12", "Empty BY"],
          ["line 7, col 10 to line 7, col 14", "Was expecting a GeneralId."],
          ["line 7, col 12 to line 7, col 12", "Unexpected token found."],
          [
            "line 7, col 12 to line 7, col 12",
            "Need name or step number here, not `N_GenInfixOp'.",
          ],
          [
            "line 7, col 10 to line 7, col 14",
            "DEF clause entry should describe a defined operator.",
          ],
          ["line 7, col 3 to line 7, col 14", "Empty BY"],
        ].map((entry) => ({ location: `${entry[0]} of module M`, message: entry[1] })),
      ),
    );
  });

  it("reports DEF clause entries that name no definition like SANY", async () => {
    await expect(
      check({
        source:
          "---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nCONSTANT c\nF == 1\nUSE DEF Later\nLater == 1\n---- MODULE Inner ----\nG == 1\n====\nI == INSTANCE Inner\nTHEOREM TRUE BY DEF x, c, F, Nope, I, I!G, I!H\nTHEOREM ASSUME NEW xx PROVE TRUE\n  BY DEF xx\nTHEOREM TRUE\n<1> PICK p : p = 1 OBVIOUS\n<1> QED BY DEF p\nHIDE DEF -., \\cup, +, Nat\n====",
        config: "",
      }),
    ).rejects.toThrow(
      createSanyError(
        [
          ["line 6, col 9 to line 6, col 13", "Unknown operator: `Later'."],
          [
            "line 6, col 9 to line 6, col 13",
            "DEF clause entry should describe a defined operator.",
          ],
          ["line 6, col 1 to line 6, col 13", "Empty USE or HIDE statement."],
          [
            "line 12, col 21 to line 12, col 21",
            "DEF clause entry should describe a defined operator.",
          ],
          [
            "line 12, col 24 to line 12, col 24",
            "DEF clause entry should describe a defined operator.",
          ],
          ["line 12, col 30 to line 12, col 33", "Unknown operator: `Nope'."],
          [
            "line 12, col 30 to line 12, col 33",
            "DEF clause entry should describe a defined operator.",
          ],
          ["line 12, col 44 to line 12, col 46", "Unknown operator: `I!H'."],
          [
            "line 12, col 44 to line 12, col 46",
            "DEF clause entry should describe a defined operator.",
          ],
          [
            "line 14, col 10 to line 14, col 11",
            "DEF clause entry should describe a defined operator.",
          ],
          ["line 14, col 3 to line 14, col 11", "Empty BY"],
          [
            "line 17, col 16 to line 17, col 16",
            "DEF clause entry should describe a defined operator.",
          ],
          ["line 17, col 9 to line 17, col 16", "Empty BY"],
          ["line 18, col 10 to line 18, col 11", "Unknown operator: `-.'."],
          [
            "line 18, col 10 to line 18, col 11",
            "DEF clause entry should describe a defined operator.",
          ],
          [
            "line 18, col 14 to line 18, col 17",
            "DEF clause entry should describe a defined operator.",
          ],
        ].map((entry) => ({ location: `${entry[0]} of module M`, message: entry[1] })),
      ),
    );
  });

  it("reports DEF clause entries that aren't names like SANY", async () => {
    await expect(
      check({
        source:
          "---- MODULE M ----\nEXTENDS Naturals\nA == 1\nB == 2\nTHEOREM TRUE BY DEF A + 1, {}, -A, A(1)\nTHEOREM TRUE BY DEF (A), A', <<A>>, A[1]\nUSE DEF A.b, B\n====",
        config: "",
      }),
    ).rejects.toThrow(
      createSanyError(
        [
          ["line 5, col 21 to line 5, col 25", "Was expecting a GeneralId."],
          ["line 5, col 23 to line 5, col 23", "Unexpected token found."],
          [
            "line 5, col 23 to line 5, col 23",
            "Need name or step number here, not `N_GenInfixOp'.",
          ],
          [
            "line 5, col 21 to line 5, col 25",
            "DEF clause entry should describe a defined operator.",
          ],
          ["line 5, col 29 to line 5, col 29", "Unexpected token found."],
          ["line 5, col 29 to line 5, col 29", "Need name or step number here, not `}'."],
          [
            "line 5, col 28 to line 5, col 29",
            "DEF clause entry should describe a defined operator.",
          ],
          ["line 5, col 32 to line 5, col 33", "Was expecting a GeneralId."],
          ["line 5, col 33 to line 5, col 33", "Unexpected token found."],
          ["line 5, col 33 to line 5, col 33", "Need name or step number here, not `N_GeneralId'."],
          [
            "line 5, col 32 to line 5, col 33",
            "DEF clause entry should describe a defined operator.",
          ],
          ["line 5, col 36 to line 5, col 39", "Was expecting a GeneralId."],
          ["line 5, col 37 to line 5, col 39", "Selector `!(...)' should not have argument(s)."],
          [
            "line 5, col 36 to line 5, col 39",
            "DEF clause entry should describe a defined operator.",
          ],
          ["line 5, col 14 to line 5, col 39", "Empty BY"],
          ["line 6, col 22 to line 6, col 22", "Unexpected token found."],
          ["line 6, col 22 to line 6, col 22", "Need name or step number here, not `N_GeneralId'."],
          [
            "line 6, col 21 to line 6, col 23",
            "DEF clause entry should describe a defined operator.",
          ],
          ["line 6, col 26 to line 6, col 27", "Was expecting a GeneralId."],
          ["line 6, col 27 to line 6, col 27", "Unexpected token found."],
          [
            "line 6, col 27 to line 6, col 27",
            "Need name or step number here, not `N_GenPostfixOp'.",
          ],
          [
            "line 6, col 26 to line 6, col 27",
            "DEF clause entry should describe a defined operator.",
          ],
          ["line 6, col 32 to line 6, col 32", "Unexpected token found."],
          ["line 6, col 32 to line 6, col 32", "Need name or step number here, not `N_GeneralId'."],
          [
            "line 6, col 30 to line 6, col 34",
            "DEF clause entry should describe a defined operator.",
          ],
          ["line 6, col 37 to line 6, col 40", "Was expecting a GeneralId."],
          ["line 6, col 38 to line 6, col 38", "Unexpected token found."],
          ["line 6, col 38 to line 6, col 38", "Need name or step number here, not `['."],
          [
            "line 6, col 37 to line 6, col 40",
            "DEF clause entry should describe a defined operator.",
          ],
          ["line 6, col 14 to line 6, col 40", "Empty BY"],
          ["line 7, col 9 to line 7, col 11", "Was expecting a GeneralId."],
          ["line 7, col 10 to line 7, col 10", "Unexpected token found."],
          ["line 7, col 10 to line 7, col 10", "Need name or step number here, not `.'."],
          [
            "line 7, col 9 to line 7, col 11",
            "DEF clause entry should describe a defined operator.",
          ],
        ].map((entry) => ({ location: `${entry[0]} of module M`, message: entry[1] })),
      ),
    );
  });

  it("rejects the arguments of a name after a prefix in a DEF clause entry, where SANY crashes", async () => {
    await expect(
      check({
        source:
          "---- MODULE M ----\n---- MODULE Inner ----\nB(x) == 2\n====\nI == INSTANCE Inner\nA == lab :: 1\nB == 2\nTHEOREM TRUE BY DEF A!B(1)\nTHEOREM TRUE BY DEF I!B(1), A!lab(1), B\n====",
        config: "",
      }),
    ).rejects.toThrow(
      createSanyError(
        [
          ["line 8, col 23 to line 8, col 23", "Selector `B' should not have argument(s)."],
          [
            "line 8, col 21 to line 8, col 26",
            "DEF clause entry should describe a defined operator.",
          ],
          ["line 8, col 14 to line 8, col 26", "Empty BY"],
          ["line 9, col 23 to line 9, col 23", "Selector `B' should not have argument(s)."],
          [
            "line 9, col 21 to line 9, col 26",
            "DEF clause entry should describe a defined operator.",
          ],
          ["line 9, col 31 to line 9, col 33", "Selector `lab' should not have argument(s)."],
          [
            "line 9, col 29 to line 9, col 36",
            "DEF clause entry should describe a defined operator.",
          ],
        ].map((entry) => ({ location: `${entry[0]} of module M`, message: entry[1] })),
      ),
    );
  });

  it.each([
    [
      "THEOREM TRUE BY DEF LET N == INSTANCE Leaf IN N!LA, A",
      ["line 4, col 25 to line 4, col 42", "line 4, col 21 to line 4, col 50"],
      [],
    ],
    [
      "USE DEF LET N == INSTANCE Leaf IN N!LA",
      ["line 4, col 13 to line 4, col 30", "line 4, col 9 to line 4, col 38"],
      [["line 4, col 1 to line 4, col 38", "Empty USE or HIDE statement."]],
    ],
    [
      "THEOREM TRUE BY DEF LET Q == I!LA IN Q",
      ["line 4, col 25 to line 4, col 33", "line 4, col 21 to line 4, col 38"],
      [["line 4, col 14 to line 4, col 38", "Empty BY"]],
    ],
  ])(
    "reports the DEF clause entry in %j, a LET with a selection, like SANY",
    async (unit, ranges, rest) => {
      await expect(
        check({
          source: `---- MODULE M ----\nA == 1\nI == INSTANCE Leaf\n${unit}\n====`,
          config: "",
          loadModule: (name) =>
            name === "Leaf" ? "---- MODULE Leaf ----\nLA == TRUE\n====" : undefined,
        }),
      ).rejects.toThrow(
        createSanyError(
          [
            [ranges[0], "Unexpected token found."],
            [ranges[0], "Need name or step number here, not `N_LetDefinitions'."],
            [ranges[1], "DEF clause entry should describe a defined operator."],
            ...rest,
          ].map((entry) => ({ location: `${entry[0]} of module M`, message: entry[1] })),
        ),
      );
    },
  );

  it.each([
    ["\\E b : k + 1", 1],
    ["\\AA b : k + 1", 2],
    ["CHOOSE b : k + 1", 1],
    ["\\EE b, d : k + 1", 1],
  ])(
    "reports an operand of the step %s, which has no bound set, like SANY",
    async (quantified, operand) => {
      await expect(
        check({
          source: `---- MODULE M ----\nEXTENDS Naturals\nCONSTANT k\nTHEOREM TRUE\n<1>1. ${quantified}\n  OBVIOUS\n<1>2. <1>1!${operand}\n  OBVIOUS\n<1> QED\n====`,
          config: "",
        }),
      ).rejects.toThrow(
        createSanyError([
          {
            location: "line 7, col 12 to line 7, col 12 of module M",
            message: `Nonexistent operand specified by \`argument selector ${operand}'.`,
          },
        ]),
      );
    },
  );

  const boxed = "[]ASSUME TRUE []PROVE TRUE";
  const inAssume = "[]ASSUME used within the scope of an ordinary ASSUME's assumptions";

  it.each([
    `THEOREM T == ${boxed}\nX == T!1`,
    "THEOREM []ASSUME NEW VARIABLE v, v = 1 []PROVE v' = 1",
    `THEOREM T == []ASSUME ${boxed}, ASSUME TRUE PROVE TRUE, ${boxed} []PROVE TRUE`,
    `THEOREM T == []ASSUME a :: ${boxed} []PROVE TRUE\nX == T!a!1`,
    `THEOREM TRUE\n<1>1. ${boxed}\n  OBVIOUS\n<1>2. SUFFICES ${boxed}\n  OBVIOUS\n<1> QED`,
    `THEOREM TRUE\n<1>1. ASSUME TRUE PROVE TRUE\n  OBVIOUS\n<1>2. ${boxed}\n  OBVIOUS\n<1> QED`,
    `THEOREM TRUE\n<1>1. SUFFICES ASSUME TRUE PROVE TRUE\n  <2>1. ${boxed}\n    OBVIOUS\n  <2> QED\n<1> QED`,
  ])("reads the []ASSUME and []PROVE in %j like SANY", async (unit) => {
    const result = await check({ source: `---- MODULE M ----\n${unit}\n====`, config: "" });
    expect(result.status).toBe("success");
  });

  it.each([
    [
      "THEOREM T == []ASSUME x = 1 PROVE x = 1",
      [["line 3, col 14 to line 3, col 21", "[]ASSUME matched by PROVE instead of []PROVE"]],
    ],
    [
      "THEOREM T == ASSUME x = 1 []PROVE x = 1",
      [["line 3, col 14 to line 3, col 19", "ASSUME matched by []PROVE instead of PROVE"]],
    ],
    [
      "THEOREM T == ASSUME x = 1, []ASSUME x = 2 []PROVE x = 2 PROVE x = 1",
      [["line 3, col 28 to line 3, col 35", inAssume]],
    ],
    [
      "THEOREM T == []ASSUME a :: []ASSUME x = 1 []PROVE x = 1 []PROVE x = 1\nX == T!a",
      [["line 4, col 6 to line 4, col 8", "ASSUME/PROVE used where an expression is required."]],
    ],
    [
      `THEOREM TRUE\n<1>1. SUFFICES ASSUME TRUE PROVE TRUE\n  OBVIOUS\n<1>2. ${boxed}\n  OBVIOUS\n<1> QED`,
      [["line 6, col 7 to line 6, col 14", inAssume]],
    ],
    [
      "THEOREM ASSUME NEW c PROVE TRUE\n<1>1. []ASSUME c PROVE c\n  OBVIOUS\n<1> QED",
      [
        ["line 4, col 7 to line 4, col 14", "[]ASSUME matched by PROVE instead of []PROVE"],
        ["line 4, col 7 to line 4, col 14", inAssume],
      ],
    ],
  ])("checks the []ASSUME in %j like SANY", async (unit, errors) => {
    await expect(
      check({ source: `---- MODULE M ----\nVARIABLE x\n${unit}\n====`, config: "" }),
    ).rejects.toThrow(
      createSanyError(
        errors.map((error) => ({ location: `${error[0]} of module M`, message: error[1] })),
      ),
    );
  });

  it("ends a CASE at the []PROVE after it like SANY", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nx == 1\nTHEOREM T == []ASSUME CASE x = 1 -> TRUE [] x = 2 -> TRUE []PROVE TRUE\n====",
      config: "",
    });
    expect(result.status).toBe("success");
  });

  it("reports an ASSUME whose CASE ends at a []PROVE like SANY", async () => {
    await expect(
      check({
        source:
          "---- MODULE M ----\nx == 1\nTHEOREM T == ASSUME CASE x = 1 -> TRUE []PROVE TRUE\n====",
        config: "",
      }),
    ).rejects.toThrow(
      createSanyError([
        {
          location: "line 3, col 14 to line 3, col 19 of module M",
          message: "ASSUME matched by []PROVE instead of PROVE",
        },
      ]),
    );
  });

  it("reports DEF clause entries of bracketed, quantified and infix shapes like SANY", async () => {
    await expect(
      check({
        source:
          "---- MODULE M ----\nA == 1\nB == 2\nTHEOREM TRUE BY DEF CASE A -> 1 [] OTHER -> 2, [a |-> 1], [a : {}], A\nTHEOREM TRUE BY DEF [v \\in {} |-> 1], \\A v, w \\in {} : TRUE, A\nTHEOREM TRUE BY DEF LET Q == 1 IN Q, A \\X B, A /\\ B, {A \\/ B}, A\nTHEOREM TRUE BY DEF [A EXCEPT ![1] = 2], [A -> B], {A : v \\in {}}, WF_A(B), A\nTHEOREM TRUE BY DEF /\\ A\n                    /\\ B\n====",
        config: "",
      }),
    ).rejects.toThrow(
      createSanyError(
        [
          ["line 4, col 26 to line 4, col 31", "Unexpected token found."],
          ["line 4, col 26 to line 4, col 31", "Need name or step number here, not `N_CaseArm'."],
          [
            "line 4, col 21 to line 4, col 45",
            "DEF clause entry should describe a defined operator.",
          ],
          ["line 4, col 49 to line 4, col 55", "Unexpected token found."],
          ["line 4, col 49 to line 4, col 55", "Need name or step number here, not `N_FieldVal'."],
          [
            "line 4, col 48 to line 4, col 56",
            "DEF clause entry should describe a defined operator.",
          ],
          ["line 4, col 60 to line 4, col 65", "Unexpected token found."],
          ["line 4, col 60 to line 4, col 65", "Need name or step number here, not `N_FieldSet'."],
          [
            "line 4, col 59 to line 4, col 66",
            "DEF clause entry should describe a defined operator.",
          ],
          ["line 5, col 22 to line 5, col 29", "Unexpected token found."],
          [
            "line 5, col 22 to line 5, col 29",
            "Need name or step number here, not `N_QuantBound'.",
          ],
          [
            "line 5, col 21 to line 5, col 36",
            "DEF clause entry should describe a defined operator.",
          ],
          ["line 5, col 42 to line 5, col 52", "Unexpected token found."],
          [
            "line 5, col 42 to line 5, col 52",
            "Need name or step number here, not `N_QuantBound'.",
          ],
          [
            "line 5, col 39 to line 5, col 59",
            "DEF clause entry should describe a defined operator.",
          ],
          ["line 6, col 25 to line 6, col 30", "Unexpected token found."],
          [
            "line 6, col 25 to line 6, col 30",
            "Need name or step number here, not `N_LetDefinitions'.",
          ],
          [
            "line 6, col 21 to line 6, col 35",
            "DEF clause entry should describe a defined operator.",
          ],
          ["line 6, col 38 to line 6, col 43", "Was expecting a GeneralId."],
          ["line 6, col 40 to line 6, col 41", "Unexpected token found."],
          [
            "line 6, col 40 to line 6, col 41",
            "Need name or step number here, not `N_GenInfixOp'.",
          ],
          [
            "line 6, col 38 to line 6, col 43",
            "DEF clause entry should describe a defined operator.",
          ],
          ["line 6, col 46 to line 6, col 51", "Was expecting a GeneralId."],
          ["line 6, col 48 to line 6, col 49", "Unexpected token found."],
          [
            "line 6, col 48 to line 6, col 49",
            "Need name or step number here, not `N_GenInfixOp'.",
          ],
          [
            "line 6, col 46 to line 6, col 51",
            "DEF clause entry should describe a defined operator.",
          ],
          ["line 6, col 55 to line 6, col 60", "Unexpected token found."],
          ["line 6, col 55 to line 6, col 60", "Need name or step number here, not `N_InfixExpr'."],
          [
            "line 6, col 54 to line 6, col 61",
            "DEF clause entry should describe a defined operator.",
          ],
          ["line 7, col 22 to line 7, col 22", "Unexpected token found."],
          ["line 7, col 22 to line 7, col 22", "Need name or step number here, not `N_GeneralId'."],
          [
            "line 7, col 21 to line 7, col 39",
            "DEF clause entry should describe a defined operator.",
          ],
          ["line 7, col 43 to line 7, col 43", "Unexpected token found."],
          ["line 7, col 43 to line 7, col 43", "Need name or step number here, not `N_GeneralId'."],
          [
            "line 7, col 42 to line 7, col 49",
            "DEF clause entry should describe a defined operator.",
          ],
          ["line 7, col 53 to line 7, col 53", "Unexpected token found."],
          ["line 7, col 53 to line 7, col 53", "Need name or step number here, not `N_GeneralId'."],
          [
            "line 7, col 52 to line 7, col 65",
            "DEF clause entry should describe a defined operator.",
          ],
          ["line 7, col 71 to line 7, col 71", "Unexpected token found."],
          ["line 7, col 71 to line 7, col 71", "Need name or step number here, not `N_GeneralId'."],
          [
            "line 7, col 68 to line 7, col 74",
            "DEF clause entry should describe a defined operator.",
          ],
          ["line 8, col 21 to line 9, col 24", "Was expecting a GeneralId."],
          ["line 9, col 21 to line 9, col 24", "Unexpected token found."],
          ["line 9, col 21 to line 9, col 24", "Need name or step number here, not `N_ConjItem'."],
          [
            "line 8, col 21 to line 9, col 24",
            "DEF clause entry should describe a defined operator.",
          ],
          ["line 8, col 14 to line 9, col 24", "Empty BY"],
        ].map((entry) => ({ location: `${entry[0]} of module M`, message: entry[1] })),
      ),
    );
  });

  it("looks up the name a binder declares in a DEF clause entry, and rejects decimals, like SANY", async () => {
    const DEF_ERROR = "DEF clause entry should describe a defined operator.";
    await expect(
      check({
        source:
          "---- MODULE M ----\nCONSTANT K\nA == 1\nB == 2\nTHEOREM TRUE BY DEF CHOOSE v : TRUE, \\E v, w : TRUE, {v \\in {} : TRUE}, A\nTHEOREM TRUE BY DEF CHOOSE <<a, b>> \\in {} : TRUE, {<<a, b>> \\in {} : TRUE}, 12.50, A\nTHEOREM TRUE BY DEF CHOOSE A : TRUE, CHOOSE K : TRUE, \\AA v : TRUE\n====",
        config: "",
      }),
    ).rejects.toThrow(
      createSanyError(
        [
          ["line 5, col 28 to line 5, col 28", "Unknown operator: `v'."],
          ["line 5, col 21 to line 5, col 35", DEF_ERROR],
          ["line 5, col 41 to line 5, col 41", "Unknown operator: `v'."],
          ["line 5, col 38 to line 5, col 51", DEF_ERROR],
          ["line 5, col 55 to line 5, col 55", "Unknown operator: `v'."],
          ["line 5, col 54 to line 5, col 70", DEF_ERROR],
          ["line 6, col 28 to line 6, col 35", "Unexpected token found."],
          [
            "line 6, col 28 to line 6, col 35",
            "Need name or step number here, not `N_IdentifierTuple'.",
          ],
          ["line 6, col 21 to line 6, col 49", DEF_ERROR],
          ["line 6, col 53 to line 6, col 60", "Unexpected token found."],
          [
            "line 6, col 53 to line 6, col 60",
            "Need name or step number here, not `N_IdentifierTuple'.",
          ],
          ["line 6, col 52 to line 6, col 75", DEF_ERROR],
          ["line 6, col 80 to line 6, col 80", "Unexpected token found."],
          ["line 6, col 80 to line 6, col 80", "Need name or step number here, not `.'."],
          ["line 6, col 78 to line 6, col 82", DEF_ERROR],
          ["line 7, col 38 to line 7, col 52", DEF_ERROR],
          ["line 7, col 59 to line 7, col 59", "Unknown operator: `v'."],
          ["line 7, col 55 to line 7, col 66", DEF_ERROR],
        ].map((error) => ({ location: `${error[0]} of module M`, message: error[1] })),
      ),
    );
  });

  it("rejects a number or a string as a DEF clause entry, where SANY crashes", async () => {
    await expect(
      check({
        source: '---- MODULE M ----\nA == 1\nTHEOREM TRUE BY DEF 1, "s", A\n====',
        config: "",
      }),
    ).rejects.toThrow(
      createSanyError(
        ["line 3, col 21 to line 3, col 21", "line 3, col 24 to line 3, col 26"].map(
          (location) => ({
            location: `${location} of module M`,
            message: "DEF clause entry should describe a defined operator.",
          }),
        ),
      ),
    );
  });

  it("rejects a DEF clause entry whose first child nests, where SANY reports line 2147483647", async () => {
    await expect(
      check({
        source:
          "---- MODULE M ----\nA == 1\nB == 2\nf == [x \\in {1} |-> x]\nF(x) == x\nTHEOREM TRUE BY DEF A + B + A, A /\\ B /\\ A, f[1] + B, A'', F(A)[1], A\n====",
        config: "",
      }),
    ).rejects.toThrow(
      createSanyError(
        [
          "line 6, col 21 to line 6, col 29",
          "line 6, col 32 to line 6, col 42",
          "line 6, col 45 to line 6, col 52",
          "line 6, col 55 to line 6, col 57",
          "line 6, col 60 to line 6, col 66",
        ].map((location) => ({
          location: `${location} of module M`,
          message: "DEF clause entry should describe a defined operator.",
        })),
      ),
    );
  });

  it("rejects a one-item junction list as a DEF clause entry, where SANY crashes", async () => {
    await expect(
      check({ source: "---- MODULE M ----\nA == 1\nTHEOREM TRUE BY DEF /\\ A\n====", config: "" }),
    ).rejects.toThrow(
      createSanyError([
        {
          location: "line 3, col 21 to line 3, col 24 of module M",
          message: "DEF clause entry should describe a defined operator.",
        },
        { location: "line 3, col 14 to line 3, col 24 of module M", message: "Empty BY" },
      ]),
    );
  });

  it("reports an @ fact as an unknown operator like SANY", async () => {
    await expect(checkNames("USE @\nTHEOREM TRUE\nBY @\nHIDE @")).rejects.toThrow(
      createSanyError([
        {
          location: "line 2, col 5 to line 2, col 5 of module M",
          message: "Unknown operator: `@'.",
        },
        {
          location: "line 4, col 4 to line 4, col 4 of module M",
          message: "Unknown operator: `@'.",
        },
        {
          location: "line 5, col 6 to line 5, col 6 of module M",
          message: "Unknown operator: `@'.",
        },
        {
          location: "In module --TLA+ BUILTINS--",
          message:
            "The only expression allowed as a fact in a HIDE is \nthe name of a theorem, assumption, or step.",
        },
      ]),
    );
  });

  it("reports an operator symbol used as a BY or USE fact like SANY", async () => {
    await expect(
      checkNames("EXTENDS Naturals\nTHEOREM TRUE\nBY \\cup, \\o\nUSE \\in"),
    ).rejects.toThrow(
      createSanyError([
        {
          location: "line 4, col 4 to line 4, col 7 of module M",
          message: "The operator \\union requires 2 arguments.",
        },
        {
          location: "line 4, col 10 to line 4, col 11 of module M",
          message: "Unknown operator: `\\o'.",
        },
        {
          location: "line 5, col 5 to line 5, col 7 of module M",
          message: "The operator \\in requires 2 arguments.",
        },
      ]),
    );
  });

  it("reports HIDE facts that name no theorem, assumption or step like SANY", async () => {
    const message =
      "The only expression allowed as a fact in a HIDE is \nthe name of a theorem, assumption, or step.";
    await expect(
      checkNames(
        'EXTENDS Naturals\nCONSTANT c\nVARIABLE y\nD == 1\nE(a) == a\nTHEOREM T == TRUE\nAXIOM A == TRUE\nHIDE 1, "s", TRUE, y, c, D, Unk, 1 + 1, E(1), T, A, LET q == 1 IN q, MODULE Naturals, {1}, l :: 1, 1.5\nHIDE T DEF D\nTHEOREM ASSUME NEW n PROVE TRUE\n<1>1. TRUE\n<1>2. ASSUME NEW m PROVE TRUE\n  <2> HIDE <1>1, <1>2, n, m, T, Q, c\n  <2>1. QED\n<1> HIDE <1>1, 1\n<1>3. QED',
      ),
    ).rejects.toThrow(
      createSanyError([
        {
          location: "line 9, col 29 to line 9, col 31 of module M",
          message: "Unknown operator: `Unk'.",
        },
        {
          location: "line 9, col 92 to line 9, col 97 of module M",
          message: "Label not in definition or proof step.",
        },
        ...[
          "line 9, col 14 to line 9, col 17 of module M",
          "line 9, col 20 to line 9, col 20 of module M",
          "line 9, col 23 to line 9, col 23 of module M",
          "line 9, col 26 to line 9, col 26 of module M",
          "In module --TLA+ BUILTINS--",
          "line 9, col 34 to line 9, col 38 of module M",
          "line 9, col 41 to line 9, col 44 of module M",
          "line 9, col 87 to line 9, col 89 of module M",
        ].map((location) => ({ location, message })),
        {
          location: "line 14, col 33 to line 14, col 33 of module M",
          message: "Unknown operator: `Q'.",
        },
        ...[
          "line 14, col 24 to line 14, col 24 of module M",
          "line 14, col 27 to line 14, col 27 of module M",
          "line 14, col 36 to line 14, col 36 of module M",
        ].map((location) => ({ location, message })),
      ]),
    );
  });

  it.each<[string, [string, string][]]>([
    [
      "THEOREM Thm3 == G0(1)!1!2\nHIDE Thm3!:",
      [
        ["line 2, col 17 to line 2, col 18 of module M", "Unknown operator: `G0'."],
        [
          "line 3, col 6 to line 3, col 11 of module M",
          "The only expression allowed as a fact in a HIDE is \nthe name of a theorem, assumption, or step.",
        ],
      ],
    ],
    [
      "Op == Unk + 1\nHIDE Op!:",
      [
        [
          "line 2, col 11 to line 2, col 11 of module M",
          "Could not find declaration or definition of symbol '+'.",
        ],
        [
          "line 2, col 7 to line 2, col 13 of module M",
          "Couldn't resolve infix operator symbol `+'.",
        ],
        [
          "line 3, col 9 to line 3, col 9 of module M",
          "An unexpected null node specified by ':'.\nThis is probably due to a previous error.",
        ],
        [
          "In module --TLA+ BUILTINS--",
          "The only expression allowed as a fact in a HIDE is \nthe name of a theorem, assumption, or step.",
        ],
      ],
    ],
  ])("locates a selection hidden in %j like SANY", async (source, errors) => {
    await expect(checkNames(source)).rejects.toThrow(
      createSanyError(errors.map((entry) => ({ location: entry[0], message: entry[1] }))),
    );
  });

  it("reports a HIDE fact whose operator SANY can't resolve, where SANY crashes", async () => {
    await expect(checkNames("CONSTANT c\nHIDE -c")).rejects.toThrow(
      createSanyError([
        {
          location: "line 3, col 6 to line 3, col 6 of module M",
          message: "Could not find declaration or definition of symbol '-.'.",
        },
        {
          location: "line 3, col 6 to line 3, col 7 of module M",
          message: "Couldn't resolve prefix operator symbol `-.'.",
        },
        {
          location: "In module --TLA+ BUILTINS--",
          message:
            "The only expression allowed as a fact in a HIDE is \nthe name of a theorem, assumption, or step.",
        },
      ]),
    );
  });

  it("accepts a selection as a DEF entry only when it ends on a LET definition, like SANY", async () => {
    const message = "DEF clause entry should describe a defined operator.";
    await expect(
      checkNames(
        "CONSTANT c\nOp == lab:: {LET L == 1 IN L, 2}\nTHEOREM TRUE\n<1>1. USE TRUE\n<1> USE DEF c!G, Op!G, Op!lab!3, Op!lab, Unk!1, <1>1!G, Op!lab!1!L\n<1> QED",
      ),
    ).rejects.toThrow(
      createSanyError(
        [
          ["line 6, col 13 to line 6, col 13", "Cannot take subexpression of `c'."],
          ["line 6, col 13 to line 6, col 15", message],
          ["line 6, col 21 to line 6, col 21", "Cannot find label `G'."],
          ["line 6, col 18 to line 6, col 21", message],
          [
            "line 6, col 31 to line 6, col 31",
            "Nonexistent operand specified by `argument selector 3'.",
          ],
          ["line 6, col 24 to line 6, col 31", message],
          ["line 6, col 34 to line 6, col 39", message],
          ["line 6, col 42 to line 6, col 44", "Unknown operator: `Unk'."],
          ["line 6, col 42 to line 6, col 46", message],
          ["line 6, col 49 to line 6, col 52", "Cannot take subexpression of `<1>1'."],
          ["line 6, col 49 to line 6, col 54", message],
        ].map((entry) => ({ location: `${entry[0]} of module M`, message: entry[1] })),
      ),
    );
  });

  it("accepts only a definition step as a DEF entry like SANY", async () => {
    const message = "DEF clause entry should describe a defined operator.";
    await expect(
      checkNames(
        "THEOREM TRUE\n<1>1. DEFINE G == 1\n<1>2. USE TRUE\n<1>3. TRUE\n  OBVIOUS\n<1> USE DEF <1>1, <1>2, <1>3, <1>4\n<1> QED",
      ),
    ).rejects.toThrow(
      createSanyError(
        [
          ["line 7, col 19 to line 7, col 22", "DEF clause entry refers to a non-definition step."],
          ["line 7, col 19 to line 7, col 22", message],
          ["line 7, col 25 to line 7, col 28", message],
          ["line 7, col 31 to line 7, col 34", "Unknown operator: `<1>4'."],
          ["line 7, col 31 to line 7, col 34", message],
        ].map((entry) => ({ location: `${entry[0]} of module M`, message: entry[1] })),
      ),
    );
  });

  it.each<[string, [string, string][]]>([
    [
      "CONSTANT c\nHIDE MODULE Naturals DEF Thm9, c",
      [
        [
          "line 3, col 13 to line 3, col 20",
          "Module `Naturals' used without being extended or instantiated.",
        ],
        ["line 3, col 26 to line 3, col 29", "Unknown operator: `Thm9'."],
        [
          "line 3, col 26 to line 3, col 29",
          "DEF clause entry should describe a defined operator.",
        ],
        [
          "line 3, col 32 to line 3, col 32",
          "DEF clause entry should describe a defined operator.",
        ],
        ["line 3, col 1 to line 3, col 32", "Empty USE or HIDE statement."],
      ],
    ],
    [
      "USE MODULE Inner\n---- MODULE Inner ----\n====",
      [
        [
          "line 2, col 12 to line 2, col 16",
          "Module `Inner' used without being extended or instantiated.",
        ],
        ["line 2, col 1 to line 2, col 16", "Empty USE or HIDE statement."],
      ],
    ],
    [
      "THEOREM TRUE\nBY MODULE Foo",
      [
        [
          "line 3, col 11 to line 3, col 13",
          "Module `Foo' used without being extended or instantiated.",
        ],
        ["line 3, col 1 to line 3, col 13", "Empty BY"],
      ],
    ],
    [
      "Op == 1\nUSE MODULE Naturals, Op DEF MODULE TLC, Op",
      [
        [
          "line 3, col 12 to line 3, col 19",
          "Module `Naturals' used without being extended or instantiated.",
        ],
        [
          "line 3, col 36 to line 3, col 38",
          "Module `TLC' used without being extended or instantiated.",
        ],
      ],
    ],
  ])("reports a module fact in %j that SANY has not processed", async (source, errors) => {
    await expect(checkNames(source)).rejects.toThrow(
      createSanyError(
        errors.map((error) => ({ location: `${error[0]} of module M`, message: error[1] })),
      ),
    );
  });

  it("accepts module facts for the modules SANY has processed and the inner modules before them", async () => {
    await expect(
      checkNames(
        "EXTENDS Sequences\n---- MODULE Inner ----\nEXTENDS FiniteSets\nUSE MODULE FiniteSets, MODULE Naturals, MODULE Inner\n====\n---- MODULE Other ----\nLOCAL INSTANCE TLC\n====\nI == INSTANCE Other\nUSE MODULE Naturals, MODULE Inner, MODULE M, MODULE TLC, MODULE FiniteSets DEF MODULE Other",
      ),
    ).resolves.toMatchObject({ status: "success" });
  });

  it("accepts a module fact for a module that only a later proof step instantiates, like SANY", async () => {
    await expect(
      checkNames(
        "USE MODULE FiniteSets, MODULE Bags\nTHEOREM TRUE\n<1>1. INSTANCE FiniteSets\n<1>2. DEFINE B == INSTANCE Bags\n<1> QED",
      ),
    ).resolves.toMatchObject({ status: "success" });
  });

  const hidden =
    "The only expression allowed as a fact in a HIDE is \nthe name of a theorem, assumption, or step.";
  it.each<[string, string, [string, string][]]>([
    [
      "a definition or a theorem",
      "EXTENDS Naturals\nCONSTANT c\nOp == 1 + 2\nPar(p) == p + 1\nLab == lab :: 1 + 2\nTHEOREM T == 1 = 1\nHIDE Op!1\nHIDE Par!1\nHIDE Par(2)!1\nHIDE Lab!lab\nHIDE Lab!lab!1\nHIDE T!1, T!<<\nHIDE T!1, T!1\nHIDE T!:\nHIDE Op!3",
      [
        ["line 8, col 6 to line 8, col 9", hidden],
        ["line 9, col 6 to line 9, col 10", "The operator Par requires 1 arguments."],
        ["In module --TLA+ BUILTINS--", hidden],
        ["line 10, col 6 to line 10, col 13", hidden],
        ["line 11, col 6 to line 11, col 12", hidden],
        ["line 12, col 6 to line 12, col 14", hidden],
        ["line 13, col 6 to line 13, col 8", hidden],
        ["line 13, col 11 to line 13, col 14", hidden],
        ["line 14, col 6 to line 14, col 8", hidden],
        ["line 14, col 11 to line 14, col 13", hidden],
        ["line 15, col 6 to line 15, col 8", hidden],
        [
          "line 16, col 9 to line 16, col 9",
          "Nonexistent operand specified by `argument selector 3'.",
        ],
      ],
    ],
    [
      "an ASSUME/PROVE theorem",
      "EXTENDS Naturals\nTHEOREM U == ASSUME NEW c, c = 1, ASSUME TRUE PROVE TRUE PROVE c = 1\nHIDE U!1\nHIDE U!2\nHIDE U!3\nHIDE U!4\nHIDE U!2!1\nHIDE U!:\nHIDE U!5",
      [
        [
          "line 5, col 8 to line 5, col 8",
          "Accessing ASSUME/PROVE clause within the scope of a declaration\n from outside that declaration's scope.",
        ],
        ["In module --TLA+ BUILTINS--", hidden],
        [
          "line 6, col 8 to line 6, col 8",
          "Accessing ASSUME/PROVE clause within the scope of a declaration\n from outside that declaration's scope.",
        ],
        [
          "line 7, col 8 to line 7, col 8",
          "Accessing ASSUME/PROVE clause within the scope of a declaration\n from outside that declaration's scope.",
        ],
        [
          "line 8, col 8 to line 8, col 8",
          "Accessing ASSUME/PROVE clause within the scope of a declaration\n from outside that declaration's scope.",
        ],
        [
          "line 10, col 8 to line 10, col 8",
          "Nonexistent operand specified by `argument selector 5'.",
        ],
      ],
    ],
    [
      "a proof step",
      "EXTENDS Naturals\nTHEOREM T == 1 = 1\n<1>1. 2 = 2\n  OBVIOUS\n<1>2. ASSUME NEW d PROVE d = d\n  OBVIOUS\n<1>3. 3 = 3\n  <2>1. HIDE <1>1!1\n  <2>2. HIDE <1>2!1\n  <2>3. HIDE <1>2!2\n  <2>4. HIDE <1>1\n  <2>5. HIDE <1>1!:\n  <2>6. HIDE <1>1!9\n  <2>7. QED\n<1>4. QED",
      [
        ["line 9, col 14 to line 9, col 19", hidden],
        [
          "line 11, col 19 to line 11, col 19",
          "Accessing ASSUME/PROVE clause within the scope of a declaration\n from outside that declaration's scope.",
        ],
        ["In module --TLA+ BUILTINS--", hidden],
        ["line 13, col 14 to line 13, col 19", hidden],
        [
          "line 14, col 19 to line 14, col 19",
          "Nonexistent operand specified by `argument selector 9'.",
        ],
      ],
    ],
    [
      "a LET or a quantifier",
      "EXTENDS Naturals\nOp == LET L == 1 + 2 IN L\nF == \\A x \\in {1} : x = 1\nHIDE Op!L\nHIDE Op!1\nHIDE F!1\nHIDE F!@\nHIDE F!(1)",
      [
        ["line 5, col 9 to line 5, col 9", "Cannot find label `L'."],
        ["In module --TLA+ BUILTINS--", hidden],
        ["line 6, col 6 to line 6, col 9", hidden],
        ["line 7, col 6 to line 7, col 8", hidden],
        ["line 8, col 6 to line 8, col 8", "Expected 1 arguments but found 0."],
        ["line 9, col 6 to line 9, col 10", hidden],
      ],
    ],
  ])(
    "reports HIDE facts that select a subexpression of %s like SANY",
    async (_name, source, errors) => {
      await expect(checkNames(source)).rejects.toThrow(
        createSanyError(
          errors.map((error) => ({
            location: error[0].startsWith("In module") ? error[0] : `${error[0]} of module M`,
            message: error[1],
          })),
        ),
      );
    },
  );

  it.each<[string, string, string]>([
    [
      "EXTENDS Naturals\nTHEOREM T == 1 = 1\n<1>1. T!1 = 1\n  OBVIOUS\n<1>2. T!3 = 1\n  OBVIOUS\n<1>3. QED",
      "line 6, col 9 to line 6, col 9 of module M",
      "Nonexistent operand specified by `argument selector 3'.",
    ],
    [
      "EXTENDS Naturals\nOp == 2\nTHEOREM T == Op = 2\nPROOF BY T!1, T!<<, T!9 DEF Op",
      "line 5, col 23 to line 5, col 23 of module M",
      "Nonexistent operand specified by `argument selector 9'.",
    ],
    [
      "EXTENDS Naturals\nTHEOREM T == 1 = 1\n<1>1. 2 = 2\n  BY T\n<1>2. QED\n  <2>1. HIDE T!1\n  <2>2. QED",
      "line 7, col 14 to line 7, col 16 of module M",
      hidden,
    ],
  ])(
    "selects from a theorem inside its own proof in %j like SANY",
    async (source, location, message) => {
      await expect(checkNames(source)).rejects.toThrow(createSanyError([{ location, message }]));
    },
  );

  it("resolves a selection through an instance in a proof like SANY", async () => {
    await expect(
      checkNames(
        "EXTENDS Naturals\n---- MODULE Inner ----\nOp == 1 + 2\n====\nI == INSTANCE Inner\nHIDE I!Op!1\nTHEOREM T == 1 = 1\n<1>1. I!Op!1 = 1\n  OBVIOUS\n<1>2. I!Op!3 = 1\n  OBVIOUS\n<1>3. QED\n  BY I!Op!4",
      ),
    ).rejects.toThrow(
      createSanyError([
        { location: "line 7, col 6 to line 7, col 11 of module M", message: hidden },
        {
          location: "line 11, col 12 to line 11, col 12 of module M",
          message: "Nonexistent operand specified by `argument selector 3'.",
        },
        {
          location: "line 14, col 11 to line 14, col 11 of module M",
          message: "Nonexistent operand specified by `argument selector 4'.",
        },
      ]),
    );
  });

  it.each<[string, [string, string][]]>([
    [
      "EXTENDS Naturals\nTHEOREM T == 1 = 1\n<1>1. DEFINE Z == 1\n<1>2. HIDE <1>1\n<1>3. USE <1>1\n<1>4. HIDE <1>2, <1>1!1\n<1>5. QED",
      [
        ["line 5, col 12 to line 5, col 15", "Step number of non-fact used as a fact"],
        ["In module --TLA+ BUILTINS--", hidden],
        ["line 6, col 11 to line 6, col 14", "Step number of non-fact used as a fact"],
        ["line 7, col 12 to line 7, col 15", "Step number of non-fact used as a fact"],
        ["line 7, col 18 to line 7, col 21", "Cannot take subexpression of `<1>1'."],
      ],
    ],
    [
      "EXTENDS Naturals\nCONSTANT c\nTHEOREM T == 1 = 1\n<1>1. DEFINE Z == 1 + 2\n<1>2. <1>1!1 = 1\n  OBVIOUS\n<1>3. c!1 = 1\n  OBVIOUS\n<1>4. QED",
      [
        ["line 6, col 7 to line 6, col 10", "Cannot take subexpression of `<1>1'."],
        ["line 8, col 7 to line 8, col 7", "Cannot take subexpression of `c'."],
      ],
    ],
    [
      "EXTENDS Naturals\nCONSTANT c\nTHEOREM T == 1 = 1\n<1>1. DEFINE Z == 1 + 2\n<1>2. HIDE <1>1!1\n<1>3. QED",
      [
        ["line 6, col 12 to line 6, col 15", "Cannot take subexpression of `<1>1'."],
        ["In module --TLA+ BUILTINS--", hidden],
      ],
    ],
    [
      "EXTENDS Naturals\nCONSTANT c\nHIDE c!1",
      [
        ["line 4, col 6 to line 4, col 6", "Cannot take subexpression of `c'."],
        ["In module --TLA+ BUILTINS--", hidden],
      ],
    ],
  ])("reports selecting from a step that is no fact in %j like SANY", async (source, errors) => {
    await expect(checkNames(source)).rejects.toThrow(
      createSanyError(
        errors.map((error) => ({
          location: error[0].startsWith("In module") ? error[0] : `${error[0]} of module M`,
          message: error[1],
        })),
      ),
    );
  });

  it("selects from operators that a DEFINE step defines for later steps like SANY", async () => {
    await expect(
      checkNames(
        "EXTENDS Naturals\nTHEOREM T == 1 = 1\n<1>1. DEFINE Z(a) == a + 1\n<1>2. Z(2)!1 = 2\n  <2>1. DEFINE Y == Z(3)!2 + 1\n  <2>2. Y!1 = Z(1)!3\n    OBVIOUS\n  <2>3. QED\n<1>3. HIDE Y!1, Z(1)!1\n<1>4. QED",
      ),
    ).rejects.toThrow(
      createSanyError([
        {
          location: "line 7, col 20 to line 7, col 20 of module M",
          message: "Nonexistent operand specified by `argument selector 3'.",
        },
        {
          location: "line 10, col 12 to line 10, col 12 of module M",
          message: "Unknown operator: `Y'.",
        },
        { location: "In module --TLA+ BUILTINS--", message: hidden },
        { location: "line 10, col 17 to line 10, col 22 of module M", message: hidden },
      ]),
    );
  });

  const goalSteps =
    "EXTENDS Naturals\nOp(a) == a + 1\nTHEOREM Thm == ASSUME NEW m \\in Nat, l1 :: m = 1 PROVE l2 :: Op(m) = m + 1\n<1>1. Thm!l2\n  OBVIOUS\n";

  it("selects into a step that selects from an ASSUME/PROVE theorem or a step like SANY", async () => {
    const result = await checkNames(
      `${goalSteps}<1>2. 1 + 1 = 2\n  OBVIOUS\n<1>3. <1>2!1\n  OBVIOUS\n<1>4. QED BY <1>1!1, <1>1!1!1!1, <1>3!1!1, <1>1!<<`,
    );
    expect(result.status).toBe("success");
  });

  it("reports selections into a step that selects from an ASSUME/PROVE theorem like SANY", async () => {
    await expect(
      checkNames(
        `${goalSteps}<1>2. <1>1!1!1 = Thm!l1\n  OBVIOUS\n<1>3. Thm!l2(1)\n  OBVIOUS\n<1>4. QED BY <1>1!2, <1>2!2!2, <1>3!1`,
      ),
    ).rejects.toThrow(
      createSanyError([
        {
          location: "line 9, col 11 to line 9, col 12 of module M",
          message: "Label `l2' used with wrong number of arguments.",
        },
        {
          location: "line 11, col 19 to line 11, col 19 of module M",
          message: "Nonexistent operand specified by `argument selector 2'.",
        },
        {
          location: "line 11, col 29 to line 11, col 29 of module M",
          message: "Nonexistent operand specified by `argument selector 2'.",
        },
        { location: "line 11, col 37 to line 11, col 37 of module M", message: noOperands },
      ]),
    );
  });

  it("selects from LET operators inside theorems and proofs like SANY", async () => {
    await expect(
      checkNames(
        "EXTENDS Naturals\nCONSTANT c\nLEMMA LET L(a, P(_, _)) == a[c] IN L(LAMBDA p : 1, c)!@\n<1>1. LET K(a) == lab:: a + 1 IN K(2)!lab!3 = K(1)!1\n<1> DEFINE D == LET J(b) == {b} IN J(c)!2\n<1>2. QED",
      ),
    ).rejects.toThrow(
      createSanyError([
        {
          location: "line 4, col 38 to line 4, col 49 of module M",
          message: "LAMBDA expression used where an expression is required.",
        },
        {
          location: "line 4, col 52 to line 4, col 52 of module M",
          message: "Expected arity 2 but found operator of arity 0.",
        },
        {
          location: "line 4, col 55 to line 4, col 55 of module M",
          message: "Nonexistent operand specified by `@'.",
        },
        {
          location: "line 5, col 43 to line 5, col 43 of module M",
          message: "Nonexistent operand specified by `argument selector 3'.",
        },
        {
          location: "line 6, col 41 to line 6, col 41 of module M",
          message: "Nonexistent operand specified by `argument selector 2'.",
        },
      ]),
    );
  });

  it("reports selecting through an expression that failed to resolve before later selectors like SANY", async () => {
    const failed =
      "Subexpression selection failed, probably due to an error in the selected expression.";
    const unexpected =
      "An unexpected null node specified by 'argument selector 1'.\nThis is probably due to a previous error.";
    const getPrefixErrors = (line: number, column: number, end: number) => [
      {
        location: `line ${line}, col ${column} to line ${line}, col ${column} of module M`,
        message: "Could not find declaration or definition of symbol '-.'.",
      },
      {
        location: `line ${line}, col ${column} to line ${line}, col ${end} of module M`,
        message: "Couldn't resolve prefix operator symbol `-.'.",
      },
    ];
    await expect(
      checkNames(
        "CONSTANT c\nOp1(a0) == -{c}\nOp2 == {-c, 1}\nA == Op1(1)!1!@ /\\ Op1(2)!1!9 /\\ Op2!1!1!@\nTHEOREM T == -c\nTHEOREM U == ASSUME -c PROVE c\nTHEOREM V == {-c, 1}\nB == T!1!@ /\\ U!1 /\\ V!1!1",
      ),
    ).rejects.toThrow(
      createSanyError([
        ...getPrefixErrors(3, 12, 15),
        ...getPrefixErrors(4, 9, 10),
        { location: "line 5, col 13 to line 5, col 13 of module M", message: failed },
        { location: "line 5, col 27 to line 5, col 27 of module M", message: failed },
        { location: "line 5, col 38 to line 5, col 38 of module M", message: unexpected },
        ...getPrefixErrors(6, 14, 15),
        ...getPrefixErrors(7, 21, 22),
        ...getPrefixErrors(8, 15, 16),
        { location: "line 9, col 8 to line 9, col 8 of module M", message: failed },
        { location: "line 9, col 17 to line 9, col 17 of module M", message: unexpected },
        { location: "line 9, col 24 to line 9, col 24 of module M", message: unexpected },
      ]),
    );
  });

  it("reports each selection of an expression that failed to resolve, and selecting through it, like SANY", async () => {
    const unexpected =
      "An unexpected null node specified by 'argument selector 1'.\nThis is probably due to a previous error.";
    await expect(
      checkNames(
        "CONSTANT c\nOp == {-c, 1}\nB == Op!1\nC == Op!1\nD == {Op!1, 1}\nE == D!1!1\nTHEOREM T == {Op!1, 2}\nUSE T!1!1",
      ),
    ).rejects.toThrow(
      createSanyError([
        {
          location: "line 3, col 8 to line 3, col 8 of module M",
          message: "Could not find declaration or definition of symbol '-.'.",
        },
        {
          location: "line 3, col 8 to line 3, col 9 of module M",
          message: "Couldn't resolve prefix operator symbol `-.'.",
        },
        { location: "line 4, col 9 to line 4, col 9 of module M", message: unexpected },
        { location: "line 5, col 9 to line 5, col 9 of module M", message: unexpected },
        { location: "line 6, col 10 to line 6, col 10 of module M", message: unexpected },
        { location: "line 7, col 10 to line 7, col 10 of module M", message: noOperands },
        { location: "line 8, col 18 to line 8, col 18 of module M", message: unexpected },
        { location: "line 9, col 9 to line 9, col 9 of module M", message: noOperands },
      ]),
    );
  });

  it.each<[string, [string, string][]]>([
    [
      "CONSTANT Cop(_)\nOp0(a0) == Cop(inner:: a0)!1\nf == Op0(1)!inner",
      [
        ["line 3, col 12 to line 3, col 14", "Cannot take subexpression of `Cop'."],
        ["line 4, col 13 to line 4, col 17", "Cannot find label `inner'."],
      ],
    ],
    [
      "Op0(a0) == Nope(inner:: a0)!1\nf == Op0(1)!inner",
      [
        ["line 2, col 12 to line 2, col 15", "Unknown operator: `Nope'."],
        ["line 3, col 13 to line 3, col 17", "Cannot find label `inner'."],
      ],
    ],
    [
      "G(y) == {y}\nOp0(a0) == G(inner:: a0, 2)!1\nf == Op0(1)!inner",
      [
        ["line 3, col 13 to line 3, col 27", "The operator G requires 1 arguments."],
        ["line 4, col 13 to line 4, col 17", "Cannot find label `inner'."],
      ],
    ],
    [
      "G(y) == {y}\nOp0(a0) == G(inner:: a0)!3\nf == Op0(1)!inner",
      [
        [
          "line 3, col 26 to line 3, col 26",
          "Nonexistent operand specified by `argument selector 3'.",
        ],
      ],
    ],
    [
      "---- MODULE Sub ----\nCONSTANT e\nS1(z) == e\n====\nSubI(q) == INSTANCE Sub WITH e <- 1\nOp0(a0) == SubI(1)!S1(inner:: a0, 2)!1\nf == Op0(1)!inner",
      [
        ["line 7, col 22 to line 7, col 36", "The operator SubI!S1 requires 1 arguments."],
        ["line 8, col 13 to line 8, col 17", "Cannot find label `inner'."],
      ],
    ],
    [
      "---- MODULE Sub ----\nCONSTANT e\nS1(z) == e\n====\nSubI(q) == INSTANCE Sub WITH e <- 1\nOp0(a0) == SubI(inner:: a0)!S1(1, 2)!1\nf == Op0(1)!inner",
      [["line 7, col 31 to line 7, col 36", "The operator SubI!S1 requires 1 arguments."]],
    ],
  ])(
    "finds a label in a failed selection's arguments only if SANY generated them, in %j",
    async (source, errors) => {
      await expect(checkNames(source)).rejects.toThrow(
        createSanyError(
          errors.map((error) => ({ location: `${error[0]} of module M`, message: error[1] })),
        ),
      );
    },
  );

  it.each<[string, [string, string][]]>([
    [
      "EXTENDS Naturals\nJ(a, Q(_)) == Q(a)\nK == lab:: 1 + 1\nOp0 == J(K!1)\nf == Op0!@\ng == Op0!1",
      [
        ["line 5, col 9 to line 5, col 13", "The operator J requires 2 arguments."],
        [
          "line 6, col 10 to line 6, col 10",
          "Choosing operand `@' of subexpression with no operands.",
        ],
        ["line 7, col 10 to line 7, col 10", noOperands],
      ],
    ],
    [
      "EXTENDS Naturals\nK == lab:: 1 + 1\nOp0 == {Nope(K!1), 2}\nf == Op0!1!1\ng == Op0!1",
      [
        ["line 4, col 9 to line 4, col 12", "Unknown operator: `Nope'."],
        ["line 5, col 12 to line 5, col 12", noOperands],
      ],
    ],
  ])(
    "reports choosing an operand of a failed expression that contains a selection, in %j, like SANY",
    async (source, errors) => {
      await expect(checkNames(source)).rejects.toThrow(
        createSanyError(
          errors.map((error) => ({ location: `${error[0]} of module M`, message: error[1] })),
        ),
      );
    },
  );

  it("selects through each reference that a selected operand names like SANY", async () => {
    await expect(
      checkNames("R == {{5}}\nQ == {R!1}\nOp == {Q!1, 2}\nB == Op!1!1!1!1!1"),
    ).rejects.toThrow(
      createSanyError([
        {
          location: "line 5, col 17 to line 5, col 17 of module M",
          message: "Selecting subexpression of expression that has none.",
        },
      ]),
    );
  });

  it.each([
    ["---- MODULE I ----\nQ == {5}\nOp == {Q!1, 2}\n====\nJ == INSTANCE I\nB == J!Op!1!1!1", 7, 15],
    [
      "---- MODULE I ----\nQ == {{5}}\nC == Q!1\n====\nJ == INSTANCE I\nB == J!C!1!1\nB2 == J!C!1!1!1",
      8,
      15,
    ],
  ])(
    "selects through a reference in an instantiated definition in %j like SANY",
    async (source, line, column) => {
      await expect(checkNames(source)).rejects.toThrow(
        createSanyError([
          {
            location: `line ${line}, col ${column} to line ${line}, col ${column} of module M`,
            message: "Selecting subexpression of expression that has none.",
          },
        ]),
      );
    },
  );

  it.each<[string, [string, string][]]>([
    [
      "EXTENDS Naturals\nRECURSIVE Rec0(_, _)\nRec0 == DOMAIN Rec0!2!2",
      [
        [
          "line 4, col 1 to line 4, col 23",
          "Definition of Rec0 has different arity than its RECURSIVE declaration.",
        ],
        ["line 4, col 16 to line 4, col 23", "The operator Rec0 requires 2 arguments."],
      ],
    ],
    [
      "Op(x) == {x}\nB == DOMAIN Op!1!2",
      [["line 3, col 13 to line 3, col 18", "The operator Op requires 1 arguments."]],
    ],
    [
      "CONSTANT C(_)\nOp(x) == {x}\nB == C(Op!1!3)",
      [["line 4, col 8 to line 4, col 13", "The operator Op requires 1 arguments."]],
    ],
    [
      "Op(x) == {x}\nH(F(_)) == F(Op!1!3)",
      [["line 3, col 14 to line 3, col 19", "The operator Op requires 1 arguments."]],
    ],
  ])(
    "checks a selection's arity right away as an argument of an operator that is not user-defined in %j like SANY",
    async (source, errors) => {
      await expect(checkNames(source)).rejects.toThrow(
        createSanyError(
          errors.map((error) => ({ location: `${error[0]} of module M`, message: error[1] })),
        ),
      );
    },
  );

  it.each<[string, [string, string][]]>([
    [
      "G(F(_)) == F(1)\nOp(x) == {x}\nB == G(Op!1!3)",
      [
        [
          "line 4, col 13 to line 4, col 13",
          "Nonexistent operand specified by `argument selector 3'.",
        ],
      ],
    ],
    [
      "G(F(_)) == F(1)\nB == G(Nope!1)",
      [["line 3, col 8 to line 3, col 11", "Unknown operator: `Nope'."]],
    ],
    [
      "G(F(_)) == F(1)\nOp(x) == {Nope(x)}\nB == G(Op!1!1)",
      [
        ["line 3, col 11 to line 3, col 14", "Unknown operator: `Nope'."],
        ["line 4, col 13 to line 4, col 13", noOperands],
      ],
    ],
  ])(
    "reports a failed selection in %j as an argument that is not an operator like SANY",
    async (source, errors) => {
      const line = source.split("\n").length + 1;
      await expect(checkNames(source)).rejects.toThrow(
        createSanyError(
          [
            ...errors,
            [
              `line ${line}, col 6 to line ${line}, col 14`,
              "Argument number 1 to operator 'G' \nshould be a 1-parameter operator.",
            ],
          ].map((error) => ({ location: `${error[0]} of module M`, message: error[1] })),
        ),
      );
    },
  );

  it.each([
    [
      "Op == {1}\nB == Op!1!:",
      "line 3, col 9 to line 3, col 9",
      "!: should not follow an operand selector.",
    ],
    [
      "Op == \\A y \\in {1} : y = 1\nB == Op!<<!:",
      "line 3, col 9 to line 3, col 10",
      "!: should not follow an operand selector.",
    ],
    [
      "Op == CASE TRUE -> 1 [] FALSE -> 2\nB == Op!1!2!:",
      "line 3, col 11 to line 3, col 11",
      "!: should not follow an operand selector.",
    ],
    [
      "Op == lab:: {1}\nB == Op!lab!:",
      "line 3, col 13 to line 3, col 13",
      "`!:' can be used only after a name and either at the end after an\noperator name or before an operator name.",
    ],
    [
      "Op == {1}\nB == Op!:!1",
      "line 3, col 9 to line 3, col 9",
      "`!:' can be used only after a name and either at the end after an\noperator name or before an operator name.",
    ],
    [
      "THEOREM T == ASSUME NEW q PROVE TRUE\nB == T!:",
      "line 3, col 6 to line 3, col 8",
      "Selected ASSUME/PROVE instead of expression.",
    ],
    [
      "THEOREM TRUE\n<1>1. ASSUME NEW q PROVE TRUE\n<1>2. <1>1!: = 1\n<1>3. QED",
      "line 4, col 7 to line 4, col 12",
      "Selected ASSUME/PROVE instead of expression.",
    ],
    [
      "THEOREM TRUE\n<1>1. SUFFICES ASSUME NEW q PROVE TRUE\n<1>2. <1>1!1!: = 1\n<1>3. QED",
      "line 4, col 12 to line 4, col 12",
      "!: should not follow an operand selector.",
    ],
    [
      "THEOREM TRUE\n<1>1. ASSUME TRUE PROVE lab:: TRUE\n<1>2. <1>1!lab!: = 1\n<1>3. QED",
      "line 4, col 16 to line 4, col 16",
      "`!:' can be used only after a name and either at the end after an\noperator name or before an operator name.",
    ],
    [
      "THEOREM TRUE\n<1>1. ASSUME TRUE PROVE TRUE\n<1>2. <1>1!:!: = 1\n<1>3. QED",
      "line 4, col 12 to line 4, col 12",
      "`!:' can be used only after a name and either at the end after an\noperator name or before an operator name.",
    ],
    [
      "THEOREM TRUE\n<1>1. ASSUME TRUE PROVE TRUE\n<1>2. <1>1!:!X = 1\n<1>3. QED",
      "line 4, col 12 to line 4, col 12",
      "A name selector here must be from a LET clause.",
    ],
  ])(
    "reports the selector before or after `!:' in %j like SANY",
    async (source, location, message) => {
      await expect(checkNames(source)).rejects.toThrow(
        createSanyError([{ location: `${location} of module M`, message }]),
      );
    },
  );

  it.each([
    [
      "---- MODULE I ----\nK == 1\n====\nJ == INSTANCE I\nB == J",
      "line 6, col 6 to line 6, col 6",
      "J",
    ],
    [
      "---- MODULE I2 ----\nK == 1\n====\n---- MODULE I ----\nL == INSTANCE I2\n====\nJ == INSTANCE I\nB == J!L",
      "line 9, col 8 to line 9, col 8",
      "J!L",
    ],
    [
      "---- MODULE I ----\nCONSTANT c\nK == c\n====\nJ(x) == INSTANCE I WITH c <- x\nB == J(1)",
      "line 7, col 6 to line 7, col 6",
      "J",
    ],
    [
      "---- MODULE I ----\nCONSTANT c\nK == c\n====\nJ(x) == INSTANCE I WITH c <- x\nTHEOREM TRUE BY J(1)",
      "line 7, col 17 to line 7, col 17",
      "J",
    ],
    [
      "---- MODULE I ----\nK == 1\n====\nB == LET J == INSTANCE I IN J",
      "line 5, col 29 to line 5, col 29",
      "J",
    ],
  ])(
    "reports an instance name used as an operator in %j like SANY",
    async (source, location, name) => {
      await expect(checkNames(source)).rejects.toThrow(
        createSanyError([
          { location: `${location} of module M`, message: `Operator name ${name} is incomplete.` },
        ]),
      );
    },
  );

  it("reports a parameterized instance name passed as an operator argument as incomplete, like SANY", async () => {
    await expect(
      checkNames(
        "---- MODULE I ----\nCONSTANT c\nK == c\n====\nJ(x) == INSTANCE I WITH c <- x\nAp(P(_)) == P(1)\nB == Ap(J)",
      ),
    ).rejects.toThrow(
      createSanyError([
        {
          location: "line 8, col 9 to line 8, col 9 of module M",
          message: "Operator name J is incomplete.",
        },
        {
          location: "line 8, col 6 to line 8, col 10 of module M",
          message: "Argument number 1 to operator 'Ap' \nshould be a 1-parameter operator.",
        },
      ]),
    );
  });

  it.each<[string, string, [string, string][]]>([
    [
      "an expression",
      "J(p) == INSTANCE I\nZ == J(Nope)",
      [
        ["line 6, col 8 to line 6, col 11", "Unknown operator: `Nope'."],
        ["line 6, col 6 to line 6, col 6", "Operator name J is incomplete."],
      ],
    ],
    [
      "a quantifier",
      "J(p) == INSTANCE I\nZ == J(\\A q \\in {1} : Nope)",
      [
        ["line 6, col 23 to line 6, col 26", "Unknown operator: `Nope'."],
        ["line 6, col 6 to line 6, col 6", "Operator name J is incomplete."],
      ],
    ],
    [
      "two arguments",
      "J(p, r) == INSTANCE I\nZ == J(Nope, Nope2)",
      [
        ["line 6, col 8 to line 6, col 11", "Unknown operator: `Nope'."],
        ["line 6, col 14 to line 6, col 18", "Unknown operator: `Nope2'."],
        ["line 6, col 6 to line 6, col 6", "Operator name J is incomplete."],
      ],
    ],
    [
      "an operator parameter",
      "J(P(_)) == INSTANCE I\nZ == J(Nope)",
      [
        ["line 6, col 8 to line 6, col 11", "Unknown operator: `Nope'."],
        ["line 6, col 6 to line 6, col 6", "Operator name J is incomplete."],
      ],
    ],
    [
      "an operator parameter given an operator",
      "J(P(_)) == INSTANCE I\nQ(a) == a\nZ == J(Q)",
      [["line 7, col 6 to line 7, col 6", "Operator name J is incomplete."]],
    ],
    [
      "a LET",
      "J(p) == INSTANCE I\nZ == LET L(q) == INSTANCE I IN L(Nope)",
      [
        ["line 6, col 34 to line 6, col 37", "Unknown operator: `Nope'."],
        ["line 6, col 32 to line 6, col 32", "Operator name L is incomplete."],
      ],
    ],
    [
      "a theorem",
      "J(p) == INSTANCE I\nTHEOREM J(Nope)",
      [
        ["line 6, col 11 to line 6, col 14", "Unknown operator: `Nope'."],
        ["line 6, col 9 to line 6, col 9", "Operator name J is incomplete."],
      ],
    ],
  ])(
    "reports the arguments of an instance name applied in %s before the name, like SANY",
    async (_description, source, errors) => {
      await expect(checkNames(`---- MODULE I ----\nK == 1\n====\n${source}`)).rejects.toThrow(
        createSanyError(
          errors.map((error) => ({ location: `${error[0]} of module M`, message: error[1] })),
        ),
      );
    },
  );

  it("accepts an instance name as a fact like SANY", async () => {
    await expect(
      checkNames(
        "---- MODULE I ----\nK == 1\n====\nJ == INSTANCE I\nUSE J\nHIDE J\nTHEOREM TRUE BY J",
      ),
    ).resolves.toMatchObject({ status: "success" });
  });

  it("reports a selection that leaves parameters unfilled under a built-in operator like SANY", async () => {
    await expect(
      checkNames(
        "EXTENDS Naturals, Sequences, TLC\nPar(a) == {a}\nL == \\A b \\in {} : lab(b) :: b\nF == \\A y \\in {1} : y = 1\nA1 == Par!1 = 1\nA2 == SUBSET Par!1\nA3 == Len(Par!1)\nA4 == Par!1 :> 1\nA5 == Print(Par!1, 1)\nA6 == IF Par!1 THEN 1 ELSE 2\nA7 == L!lab = 1\nA8 == F!@ = 1\nA9 == SelectSeq(<<>>, Par!1)\nTHEOREM T == 1 = 1\n<1>1. DEFINE Z(c) == c + 1\n<1>2. Z!1 = 1\n  OBVIOUS\n<1>3. QED",
      ),
    ).rejects.toThrow(
      createSanyError(
        [
          ["line 6, col 7 to line 6, col 11", "The operator Par requires 1 arguments."],
          ["line 7, col 14 to line 7, col 18", "The operator Par requires 1 arguments."],
          ["line 8, col 11 to line 8, col 15", "The operator Par requires 1 arguments."],
          ["line 9, col 7 to line 9, col 11", "The operator Par requires 1 arguments."],
          ["line 10, col 13 to line 10, col 17", "The operator Par requires 1 arguments."],
          ["line 11, col 10 to line 11, col 14", "The operator Par requires 1 arguments."],
          ["line 12, col 9 to line 12, col 11", "Label `lab' used with wrong number of arguments."],
          ["line 13, col 7 to line 13, col 9", "Expected 1 arguments but found 0."],
          ["line 17, col 7 to line 17, col 9", "The operator Z requires 1 arguments."],
        ].map((error) => ({ location: `${error[0]} of module M`, message: error[1] })),
      ),
    );
  });

  it("checks the arguments of a RECURSIVE operator that is never defined like SANY", async () => {
    await expect(
      checkNames(
        "CONSTANT c\nRECURSIVE R(_, _), S\nA == R(1, R) /\\ R(S, LAMBDA p : p) /\\ R(c, c)\nTHEOREM R(c, R) = 1",
      ),
    ).rejects.toThrow(
      createSanyError([
        {
          location: "line 4, col 11 to line 4, col 11 of module M",
          message: "The operator R requires 2 arguments.",
        },
        {
          location: "line 4, col 22 to line 4, col 33 of module M",
          message: "LAMBDA expression used where an expression is required.",
        },
        {
          location: "line 5, col 1 to line 5, col 19 of module M",
          message: "A THEOREM may not appear within a recursive definition section.",
        },
        {
          location: "line 5, col 14 to line 5, col 14 of module M",
          message: "The operator R requires 2 arguments.",
        },
        {
          location: "line 6, col 1 to line 6, col 10 of module M",
          message: "A VARIABLE declaration may not appear within a recursive definition section.",
        },
        {
          location: "line 3, col 11 to line 3, col 17 of module M",
          message: "Symbol R declared in RECURSIVE statement but not defined.",
        },
        {
          location: "line 3, col 20 to line 3, col 20 of module M",
          message: "Symbol S declared in RECURSIVE statement but not defined.",
        },
      ]),
    );
  });

  it("selects from a RECURSIVE operator by its declared arity like SANY", async () => {
    await expect(
      checkNames(
        "EXTENDS Naturals\nRECURSIVE R(_)\nR == lab :: 1 + 2\nA == R!lab\nB == R(1)!lab\nC == {R!1}\nD == LET RECURSIVE Q(_, _)\n         Q(x) == x + 1\n     IN Q!1 + Q(1)!1 + Q(1, 2)!1",
      ),
    ).rejects.toThrow(
      createSanyError(
        [
          [
            "line 4, col 1 to line 4, col 17",
            "Definition of R has different arity than its RECURSIVE declaration.",
          ],
          ["line 5, col 6 to line 5, col 10", "The operator R requires 1 arguments."],
          ["line 6, col 6 to line 6, col 13", "Expected 0 arguments but found 1."],
          ["line 7, col 7 to line 7, col 9", "The operator R requires 1 arguments."],
          [
            "line 9, col 10 to line 9, col 22",
            "Definition of Q has different arity than its RECURSIVE declaration.",
          ],
          ["line 10, col 9 to line 10, col 11", "The operator Q requires 2 arguments."],
          ["line 10, col 16 to line 10, col 18", "The operator Q requires 2 arguments."],
          ["line 10, col 24 to line 10, col 32", "Expected 1 arguments but found 2."],
        ].map((error) => ({ location: `${error[0]} of module M`, message: error[1] })),
      ),
    );
  });

  it("checks an application of a RECURSIVE operator once, where it is written, like SANY", async () => {
    await expect(
      checkNames(
        "EXTENDS Naturals\nRECURSIVE R(_, _)\nOp1 == lab :: R(0, 1)\nR(a) == a\nA == Op1!lab\nB == R(0, 1)",
      ),
    ).rejects.toThrow(
      createSanyError([
        {
          location: "line 5, col 1 to line 5, col 9 of module M",
          message: "Definition of R has different arity than its RECURSIVE declaration.",
        },
        {
          location: "line 7, col 6 to line 7, col 12 of module M",
          message:
            "Wrong number of arguments (2) given to operator 'R', \nwhich requires 1 arguments.",
        },
      ]),
    );
  });

  it("checks the arguments of a parameterized instance in a selection like SANY", async () => {
    await expect(
      checkNames(
        "EXTENDS Naturals\n---- MODULE Inner ----\nH == lab :: 1 + 2\nG(q) == q + 1\n====\nI0(p) == INSTANCE Inner\nA == I0(1, 2)!H!1\nB == I0(1)!H!1\nC == I0!H!1\nD == I0(1)!G(2)!1\nE == I0(1)!G!1\nF == I0(1, 2)!H!lab",
      ),
    ).rejects.toThrow(
      createSanyError(
        [
          ["line 8, col 8 to line 8, col 13", "The operator I0 requires 1 arguments."],
          ["line 10, col 6 to line 10, col 11", "The operator I0 requires 1 arguments."],
          ["line 12, col 6 to line 12, col 14", "The operator I0!G requires 1 arguments."],
          ["line 13, col 8 to line 13, col 13", "The operator I0 requires 1 arguments."],
        ].map((error) => ({ location: `${error[0]} of module M`, message: error[1] })),
      ),
    );
  });

  it.each<[string, [string, string][]]>([
    [
      "EXTENDS Naturals\nTHEOREM T == \\A n \\in {1} : n = 1\n<1>1. TAKE n \\in {1}\n<1>2. PICK k \\in {1}, j \\in {2} : k = j\n  OBVIOUS\n<1>3. <1>2!(1, 2) = 1\n  OBVIOUS\n<1>5. <1>2!2!1 = 2\n  OBVIOUS\n<1>6. <1>2!3 = 2\n  OBVIOUS\n<1>7. <1>1!1 = 1\n  OBVIOUS\n<1>8. <1>2 = 1\n  OBVIOUS\n<1>9. <1>1!2 = 1\n  OBVIOUS\n<1>10. QED",
      [
        [
          "line 11, col 12 to line 11, col 12",
          "Nonexistent operand specified by `argument selector 3'.",
        ],
        ["line 15, col 7 to line 15, col 10", "PICK proof step selected instead of expression."],
        [
          "line 17, col 12 to line 17, col 12",
          "Nonexistent operand specified by `argument selector 2'.",
        ],
      ],
    ],
    [
      "EXTENDS Naturals\nTHEOREM T == 1 = 1 => 2 = 2\n<1>1. HAVE 1 = 1\n<1>2. CASE 2 = 2\n  <2>1. <1>2!1!1 = 2\n    OBVIOUS\n  <2>2. <1>2!2 = 2\n    OBVIOUS\n  <2>3. QED\n<1>3. WITNESS 1, 2\n<1>4. <1>1!1 = TRUE\n  OBVIOUS\n<1>5. <1>3!2 = 2\n  OBVIOUS\n<1>6. <1>3!3 = 2\n  OBVIOUS\n<1>7. <1>1 = 1\n  OBVIOUS\n<1>8. QED",
      [
        [
          "line 8, col 14 to line 8, col 14",
          "Nonexistent operand specified by `argument selector 2'.",
        ],
        [
          "line 16, col 12 to line 16, col 12",
          "Nonexistent operand specified by `argument selector 3'.",
        ],
        ["line 18, col 7 to line 18, col 10", "HAVE proof step selected instead of expression."],
      ],
    ],
    [
      "EXTENDS Naturals\nTHEOREM T == 1 = 1\n<1>1. SUFFICES 2 = 2\n  OBVIOUS\n<1>2. <1>1 = 1\n  OBVIOUS\n<1>3. <1>1!1 = 1\n  OBVIOUS\n<1>4. QED\n  <2>1. <1>4!1 = 1\n    OBVIOUS\n  <2>2. <1>4 = 1\n    OBVIOUS\n  <2>3. QED\n    BY <1>1, <1>4",
      [
        ["line 6, col 7 to line 6, col 10", "SUFFICES proof step selected instead of expression."],
        [
          "line 11, col 14 to line 11, col 14",
          "Nonexistent operand specified by `argument selector 1'.",
        ],
        [
          "line 13, col 9 to line 13, col 12",
          "QED step proof step selected instead of expression.",
        ],
      ],
    ],
  ])(
    "checks selections of PICK, TAKE, HAVE, CASE, WITNESS, SUFFICES and QED steps in %j like SANY",
    async (source, errors) => {
      await expect(checkNames(source)).rejects.toThrow(
        createSanyError(
          errors.map((error) => ({ location: `${error[0]} of module M`, message: error[1] })),
        ),
      );
    },
  );

  it("rejects an ASSUME/PROVE theorem or step used as an expression or operator like SANY", async () => {
    await expect(
      checkNames(
        "THEOREM T == ASSUME NEW q PROVE TRUE\nA == T = 1\nB == T(1) = 1\nOp(G(_)) == 1\nC == Op(T)\nTHEOREM TRUE\n<1>1. ASSUME NEW r PROVE TRUE\n<1>2. <1>1 = 1\n<1>3. QED BY <1>1",
      ),
    ).rejects.toThrow(
      createSanyError(
        [
          ["line 3, col 6 to line 3, col 6", "ASSUME/PROVE used where an expression is required."],
          ["line 4, col 7 to line 4, col 9", "The operator T requires 0 arguments."],
          ["line 6, col 9 to line 6, col 9", "Expected arity 1 but found operator of arity 0."],
          [
            "line 6, col 6 to line 6, col 10",
            "Argument number 1 to operator 'Op' \nshould be a 1-parameter operator.",
          ],
          ["line 9, col 7 to line 9, col 10", "ASSUME/PROVE used where an expression is required."],
        ].map((error) => ({ location: `${error[0]} of module M`, message: error[1] })),
      ),
    );
  });

  it("selects from a definition that an earlier definition of the same DEFINE step makes, like SANY", async () => {
    await expect(
      checkNames(
        "EXTENDS Naturals\nTHEOREM T == 1 = 1\n<1>1. DEFINE Z == 1 + 2\n             W == Z!1 + 1\n             V == Z!3\n<1>2. W!1!3 = 2\n<1>3. QED",
      ),
    ).rejects.toThrow(
      createSanyError(
        ["line 6, col 21 to line 6, col 21", "line 7, col 11 to line 7, col 11"].map(
          (location) => ({
            location: `${location} of module M`,
            message: "Nonexistent operand specified by `argument selector 3'.",
          }),
        ),
      ),
    );
  });

  it("selects a label itself, not its unresolved body, like SANY", async () => {
    await expect(
      checkNames("CONSTANT c\nB == lab :: -c\nD == {B!lab, 1}\nE == D!1\nG == D!1!1 \\/ E!1"),
    ).rejects.toThrow(
      createSanyError([
        {
          location: "line 3, col 13 to line 3, col 13 of module M",
          message: "Could not find declaration or definition of symbol '-.'.",
        },
        {
          location: "line 3, col 13 to line 3, col 14 of module M",
          message: "Couldn't resolve prefix operator symbol `-.'.",
        },
      ]),
    );
  });

  it("passes an operator whose definition has fewer parameters than its RECURSIVE declaration, where SANY crashes", async () => {
    await expect(
      checkNames("RECURSIVE R(_, _)\nR == 1\nL(P(_, _)) == 1\nA == L(R)"),
    ).rejects.toThrow(
      createSanyError([
        {
          location: "line 3, col 1 to line 3, col 6 of module M",
          message: "Definition of R has different arity than its RECURSIVE declaration.",
        },
      ]),
    );
  });

  it.each([
    ["6", "success"],
    ["7", "invariant-violation"],
  ])(
    "folds with a RECURSIVE operator that takes an operator before its last parameter, as SANY and TLC do, to compare with %s",
    async (sum, status) => {
      const result = await check({
        source: `---- MODULE M ----
EXTENDS Naturals
RECURSIVE Fold(_, _, _)
Fold(Op(_, _), v, S) ==
  IF S = {} THEN v ELSE LET w == CHOOSE x \\in S : TRUE IN Fold(Op, Op(v, w), S \\ {w})
Add(a, b) == a + b
VARIABLE x
Init == x = Fold(Add, 0, {1, 2, 3})
Next == UNCHANGED x
Sum == x = ${sum}
====`,
        config: "INIT Init\nNEXT Next\nINVARIANT Sum",
      });
      expect(result.status).toBe(status);
    },
  );

  it("accepts an operator parameter before the last one of a LET's RECURSIVE operator, as SANY does", async () => {
    const result = await checkNames(
      "ASSUME LET RECURSIVE Map(_, _)\n           Map(f(_), n) == IF n = 1 THEN f(n) ELSE Map(f, 1)\n       IN Map(LAMBDA a : <<a>>, 2) = <<1>>",
    );
    expect(result.status).toBe("success");
  });

  it("reports an operator as the last parameter of a RECURSIVE operator, as SANY does", async () => {
    await expect(checkNames("RECURSIVE Map(_, _)\nMap(s, f(_)) == 1")).rejects.toThrow(
      createSanyError([
        {
          location: "line 3, col 1 to line 3, col 17 of module M",
          message: "Definition of Map has different arity than its RECURSIVE declaration.",
        },
      ]),
    );
  });

  it.each([
    [
      "an operator defined twice",
      "Foo == 1\nFoo(a) == 2",
      "I == INSTANCE Inner WITH c <- 1\nU == I!Foo(1)",
      [
        ["line 5, col 1 to line 5, col 11", "Operator Foo already defined or declared."],
        [
          "line 5, col 1 to line 5, col 11",
          "Multiply-defined symbol 'Foo': this definition or declaration conflicts \nwith the one at line 4, col 1 to line 4, col 8 of module M.",
        ],
        ["line 8, col 11 to line 8, col 13", "The operator I!Foo requires 0 arguments."],
      ],
    ],
    [
      "an operator named like a theorem",
      "THEOREM Foo == TRUE\nFoo(a) == 2",
      "I == INSTANCE Inner WITH c <- 1\nU == I!Foo(1)",
      [
        ["line 5, col 1 to line 5, col 11", "Operator Foo already defined or declared."],
        [
          "line 5, col 1 to line 5, col 11",
          "Multiply-defined symbol 'Foo': this definition or declaration conflicts \nwith the one at line 4, col 1 to line 4, col 19 of module M.",
        ],
        ["line 8, col 11 to line 8, col 13", "The operator I!Foo requires 0 arguments."],
      ],
    ],
    [
      "a built-in operator",
      "a -+-> b == 1",
      "I == INSTANCE Inner WITH c <- 1\nU == I!-+->",
      [
        ["line 4, col 1 to line 4, col 13", "Operator -+-> already defined or declared."],
        [
          "line 4, col 1 to line 4, col 13",
          "Symbol -+-> is a built-in operator, and cannot be redefined.",
        ],
        ["line 7, col 6 to line 7, col 11", "Unknown operator: `I!-+->'."],
      ],
    ],
    [
      "a built-in operator through an unnamed instance",
      "a -+-> b == 1",
      "INSTANCE Inner WITH c <- 1",
      [
        ["line 4, col 1 to line 4, col 13", "Operator -+-> already defined or declared."],
        [
          "line 4, col 1 to line 4, col 13",
          "Symbol -+-> is a built-in operator, and cannot be redefined.",
        ],
      ],
    ],
  ])(
    "leaves out of an instance %s that SANY doesn't bind",
    async (_description, definitions, instance, errors) => {
      await expect(
        checkNames(`---- MODULE Inner ----\nCONSTANT c\n${definitions}\n====\n${instance}`),
      ).rejects.toThrow(
        createSanyError(
          errors.map((error) => ({ location: `${error[0]} of module M`, message: error[1] })),
        ),
      );
    },
  );

  it.each([
    [
      "a named instance of a definition and a theorem",
      "---- MODULE Inner ----\nCONSTANT c\nL == 1 ++ 2\nTHEOREM T == 1 ++ 2\n====\nI == INSTANCE Inner WITH c <- 1",
      [
        [
          "line 4, col 8 to line 4, col 9",
          "Could not find declaration or definition of symbol '++'.",
        ],
        ["line 4, col 6 to line 4, col 11", "Couldn't resolve infix operator symbol `++'."],
        [
          "line 5, col 16 to line 5, col 17",
          "Could not find declaration or definition of symbol '++'.",
        ],
        ["line 5, col 14 to line 5, col 19", "Couldn't resolve infix operator symbol `++'."],
        [
          "line 7, col 1 to line 7, col 31",
          "Substitution error, probably due to error \nin module being instantiated.",
        ],
        [
          "line 7, col 1 to line 7, col 31",
          "Substitution error, probably due to error in module being instantiated.",
        ],
      ],
    ],
    [
      "an unnamed instance",
      "---- MODULE Inner ----\nCONSTANT c\nL == [1]\n====\nINSTANCE Inner WITH c <- 1",
      [
        ["line 4, col 6 to line 4, col 6", "Unsupported expression type `['."],
        [
          "line 6, col 1 to line 6, col 26",
          "Substitution error, probably due to error \nin module being instantiated.",
        ],
      ],
    ],
    [
      "a named instance, but not an unnamed one, of a definition from a module without parameters",
      "---- MODULE E ----\nL == (1 ++ 2)[3]\n====\n---- MODULE Inner ----\nEXTENDS E\nCONSTANT c\n====\nI == INSTANCE Inner WITH c <- 1\nINSTANCE Inner WITH c <- 2",
      [
        [
          "line 3, col 9 to line 3, col 10",
          "Could not find declaration or definition of symbol '++'.",
        ],
        ["line 3, col 7 to line 3, col 12", "Couldn't resolve infix operator symbol `++'."],
        [
          "line 9, col 1 to line 9, col 31",
          "Substitution error, probably due to error \nin module being instantiated.",
        ],
      ],
    ],
    [
      "an instance of a definition that another instance copies unchanged",
      "---- MODULE E ----\nL == 1 ++ 2\n====\n---- MODULE Inner ----\nCONSTANT c\nJ == INSTANCE E\n====\nI == INSTANCE Inner WITH c <- 1",
      [
        [
          "line 3, col 8 to line 3, col 9",
          "Could not find declaration or definition of symbol '++'.",
        ],
        ["line 3, col 6 to line 3, col 11", "Couldn't resolve infix operator symbol `++'."],
        [
          "line 9, col 1 to line 9, col 31",
          "Substitution error, probably due to error \nin module being instantiated.",
        ],
      ],
    ],
    [
      "the instance that substitutes in it first",
      "---- MODULE E ----\nCONSTANT d\nL == 1 ++ 2\n====\n---- MODULE Inner ----\nCONSTANT c\nJ == INSTANCE E WITH d <- c\n====\nI == INSTANCE Inner WITH c <- 1",
      [
        [
          "line 4, col 8 to line 4, col 9",
          "Could not find declaration or definition of symbol '++'.",
        ],
        ["line 4, col 6 to line 4, col 11", "Couldn't resolve infix operator symbol `++'."],
        [
          "line 8, col 1 to line 8, col 27",
          "Substitution error, probably due to error \nin module being instantiated.",
        ],
      ],
    ],
    [
      "instances that substitute into a RECURSIVE operator that nothing defines",
      "---- MODULE A ----\nCONSTANT c\nRECURSIVE G\n====\nI == INSTANCE A WITH c <- 1\nINSTANCE A WITH c <- 2",
      [
        [
          "line 4, col 11 to line 4, col 11",
          "Symbol G declared in RECURSIVE statement but not defined.",
        ],
        [
          "line 6, col 1 to line 6, col 27",
          "Substitution error, probably due to error \nin module being instantiated.",
        ],
        [
          "line 7, col 1 to line 7, col 22",
          "Substitution error, probably due to error \nin module being instantiated.",
        ],
      ],
    ],
    [
      "LET and proof instances",
      "---- MODULE Inner ----\nCONSTANT c\nL == 1 ++ 2\nTHEOREM T == 1 ++ 2\n====\nI0 == INSTANCE Inner WITH c <- 1\nD == LET K == INSTANCE Inner WITH c <- 1 IN TRUE\nTHEOREM ASSUME NEW CONSTANT y PROVE LET K == INSTANCE Inner WITH c <- y IN TRUE\nTHEOREM TRUE\n<1> N == INSTANCE Inner WITH c <- 1\n<1>1. LET K == INSTANCE Inner WITH c <- 1 IN TRUE\n  OBVIOUS\n<1> INSTANCE Inner WITH c <- 1\n<1> QED",
      [
        [
          "line 4, col 8 to line 4, col 9",
          "Could not find declaration or definition of symbol '++'.",
        ],
        ["line 4, col 6 to line 4, col 11", "Couldn't resolve infix operator symbol `++'."],
        [
          "line 5, col 16 to line 5, col 17",
          "Could not find declaration or definition of symbol '++'.",
        ],
        ["line 5, col 14 to line 5, col 19", "Couldn't resolve infix operator symbol `++'."],
        ...[
          "line 7, col 1 to line 7, col 32",
          "line 8, col 10 to line 8, col 40",
          "line 9, col 41 to line 9, col 71",
          "line 11, col 5 to line 11, col 35",
          "line 12, col 11 to line 12, col 41",
          "line 14, col 5 to line 14, col 30",
        ].flatMap((location) => [
          [location, "Substitution error, probably due to error \nin module being instantiated."],
          [location, "Substitution error, probably due to error in module being instantiated."],
        ]),
      ],
    ],
  ])("reports a body SANY fails to generate in %s", async (_description, source, errors) => {
    await expect(checkNames(source)).rejects.toThrow(
      createSanyError(
        errors.map((error) => ({ location: `${error[0]} of module M`, message: error[1] })),
      ),
    );
  });
});

describe("a module of constant definitions alone matches SANY", () => {
  const checkDefinitions = (source: string) =>
    check({ source: `---- MODULE M ----\n${source}\n====`, config: "" });

  it.each([
    [
      "f == [a |-> 1, b |-> 2, a |-> 1]",
      [["line 2, col 25 to line 2, col 25", "Non-unique fields in constructor."]],
      [],
    ],
    [
      "a ' == a",
      [
        ["line 2, col 1 to line 2, col 8", "Operator ' already defined or declared."],
        [
          "line 2, col 1 to line 2, col 8",
          "Symbol ' is a built-in operator, and cannot be redefined.",
        ],
      ],
      [],
    ],
    [
      "G == LET H == 1\n         RECURSIVE H, K\n     IN H",
      [
        [
          "line 3, col 20 to line 3, col 20",
          "Symbol H declared in RECURSIVE statement but not defined.",
        ],
        [
          "line 3, col 23 to line 3, col 23",
          "Symbol K declared in RECURSIVE statement but not defined.",
        ],
      ],
      [
        [
          "line 3, col 20 to line 3, col 20",
          "Multiple declarations or definitions for symbol H.  \nThis duplicates the one at line 2, col 10 to line 2, col 15 of module M.",
        ],
      ],
    ],
  ])("rejects %j", async (source, errors, warnings) => {
    await expect(checkDefinitions(source)).rejects.toMatchObject({
      sany: {
        errors: errors.map((error) => ({ location: `${error[0]} of module M`, message: error[1] })),
        warnings: warnings.map((warning) => ({
          location: `${warning[0]} of module M`,
          message: warning[1],
        })),
      },
    });
  });

  const modules: Record<string, string> = {
    Vars: "---- MODULE Vars ----\nVARIABLE x\n====",
    Reads: "---- MODULE Reads ----\nEXTENDS Vars\nF == x\n====",
  };
  const checkReads = (source: string, config: string) =>
    check({ source, config, loadModule: (name) => modules[name] });

  it("levels a definition of a variable that it extends as SANY does", async () => {
    await expect(
      checkReads("---- MODULE R ----\nEXTENDS Reads\nASSUME F\n====", ""),
    ).rejects.toMatchObject({
      sany: {
        errors: [
          {
            location: "line 3, col 1 to line 3, col 8 of module R",
            message:
              "Level error: assumptions must be level 0 (Constant), \nbut this one has level 1.",
          },
        ],
      },
    });
    const result = await checkReads(
      "---- MODULE R ----\nEXTENDS Reads\nInit == F = 0\nNext == UNCHANGED x\n====",
      "INIT Init\nNEXT Next",
    );
    expect([result.status, result.distinctStates]).toEqual(["success", 1]);
  });

  it.each(["f == [a |-> 1, b |-> 2]", "a ^+ == a", "G == LET H == 1\n     IN H"])(
    "accepts %j",
    async (source) => {
      expect((await checkDefinitions(source)).status).toBe("success");
    },
  );
});
