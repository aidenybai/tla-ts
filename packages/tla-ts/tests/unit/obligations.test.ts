import { describe, expect, it } from "vite-plus/test";
import { formatSummary, getObligations } from "../../src/obligations";
import {
  adjoinAll,
  createContextMap,
  getFresh,
  type Expr,
  type Hyp,
} from "../../src/obligations/expression";
import { getExprLevel } from "../../src/obligations/levels";
import { findMethods } from "../../src/prover/prep/methods";
import { createPrepSession, normalizeExpand } from "../../src/prover/prep/normalize";

const getTexts = (body: string) =>
  getObligations(
    [{ file: "M.tla", source: `---- MODULE M ----\nEXTENDS Naturals\n${body}\n====\n` }],
    () => undefined,
  )[0].obligations.map((obligation) => obligation.text);

describe("proof obligations match tlapm", () => {
  it("checks an action at the end of a long ASSUME list within a proof step", () => {
    const source = `---- MODULE Test ----
VARIABLE x
ENABLEDaxioms == TRUE (*{ by (prover:"enabledaxioms") }*)
THEOREM TRUE
<1>1. ASSUME ${"TRUE, ".repeat(130_000)}x' = 0 PROVE TRUE
  BY ENABLEDaxioms
<1> QED OBVIOUS
====
`;
    const warnings: string[] = [];
    getObligations([{ file: "Test.tla", source }], () => undefined, {
      lines: { start: 0, end: 0 },
      onWarning: (warning) => warnings.push(warning.text),
    });
    expect(warnings).toEqual([
      'File "Test.tla", line 6, characters 3-4:\nError: ENABLEDaxioms depends on assumption of expression level > 1',
    ]);
  });

  it("ignores the level of a definition that an ENABLEDaxioms step doesn't use", () => {
    const [module] = getObligations(
      [
        {
          file: "Test.tla",
          source: `---- MODULE Test ----
ENABLEDaxioms == TRUE (*{ by (prover:"enabledaxioms") }*)
VARIABLE x
B == (x')'
A == x = 1
THEOREM ENABLED (x' = 1) <=> TRUE
<1>1. A OMITTED
<1>2. QED BY <1>1, ENABLEDaxioms
====`,
        },
      ],
      () => undefined,
    );
    expect(module.obligations[0].isEnabledAxiomsSound).toBe(true);
  });

  it("reads a proof of 5,000 sibling steps", () => {
    const steps = Array.from({ length: 5_000 }, (_value, index) => `<1>${index + 1}. TRUE OBVIOUS`);
    const source = `---- MODULE Test ----\nTHEOREM TRUE\n${steps.join("\n")}\n<1> QED OBVIOUS\n====\n`;
    const [result] = getObligations([{ file: "Test.tla", source }], () => undefined, {
      lines: { start: 5_003, end: 5_003 },
    });
    expect(result.obligations.map((obligation) => obligation.locus?.startLine)).toEqual([5_003]);
  });

  it("keeps the original function binding inside an imported LET", () => {
    const source =
      "---- MODULE Test ----\nI == INSTANCE Inner\nTHEOREM I!C = FALSE BY DEF I!C, I!A, I!B\n====\n";
    const inner =
      "---- MODULE Inner ----\nA == TRUE\nB == FALSE\nC == LET D[x \\in {0}] == A IN D[0]\n====\n";
    const modules = getObligations([{ file: "Test.tla", source }], (name) =>
      name === "Inner" ? { file: "Inner.tla", source: inner } : undefined,
    );
    expect(modules[0].obligations[0].text).toContain("D == [x \\in {0} |-> I!A]");
  });

  it("binds the parameters of definitions with prover pragmas", () => {
    expect(getTexts('P(x) == x (*{ by (prover:"zenon") }*)\nTHEOREM TRUE BY DEF P')).toEqual([
      "ASSUME P(x) == x\nPROVE  TRUE\n",
    ]);
  });

  it("reports unknown names inside definitions with prover pragmas", () => {
    expect(() =>
      getTexts('P == NotThere (*{ by (prover:"zenon") }*)\nTHEOREM TRUE OBVIOUS'),
    ).toThrow('Operator "NotThere" not found');
  });

  it("resolves an imported definition 12,000 theorems before its use", () => {
    const source =
      "---- MODULE Test ----\nI == INSTANCE Inner\nTHEOREM I!Z BY DEF I!A, I!Z\n====\n";
    const inner = `---- MODULE Inner ----
A == TRUE
${"THEOREM TRUE OMITTED\n".repeat(12_000)}Z == A
====
`;
    const modules = getObligations([{ file: "Test.tla", source }], (name) =>
      name === "Inner" ? { file: "Inner.tla", source: inner } : undefined,
    );
    expect(modules[0].obligations.map((obligation) => obligation.text)).toEqual([
      "ASSUME I!A == TRUE,\n       I!Z == I!A\nPROVE  I!Z\n",
    ]);
  });

  it("keeps the LET instance bound to the quantified variable after omitting a theorem", () => {
    const source = String.raw`---- MODULE M ----
EXTENDS Naturals
---- MODULE Inner ----
VARIABLE y
A == y'
THEOREM B == []TRUE
====
VARIABLE z
M == INSTANCE Inner WITH y <- z
THEOREM \EE x: LET Q == INSTANCE Inner WITH y <- x IN Q!A OBVIOUS
====
`;
    const modules = getObligations([{ file: "M.tla", source }], () => undefined);
    expect(modules[1].obligations.at(-1)?.text).toBe(
      "ASSUME NEW VARIABLE z\nPROVE  \\EE x : LET Q!A == x'\n               IN  Q!A\n",
    );
  });

  it("distinguishes instance arguments from outer variables and operator arguments", () => {
    const source = String.raw`---- MODULE M ----
EXTENDS Naturals
---- MODULE Inner ----
CONSTANTS C, D
VARIABLES x, y
X == C = x
Y(z) == X /\ (z = D) /\ (y = x)
====
VARIABLES r, s
Outer == TRUE
I(a,b) == INSTANCE Inner WITH C <- Outer, D <- a, x <- b, y <- s
J == INSTANCE Inner WITH C <- s, D <- r, x <- r, y <- s
THEOREM I(r,s)!Y(r) BY DEF I!Y, I!X
THEOREM J!Y(r) BY DEF J!Y, J!X
====
`;
    const modules = getObligations([{ file: "M.tla", source }], () => undefined);
    expect(modules[1].obligations.map((obligation) => obligation.text)).toEqual([
      "ASSUME NEW VARIABLE r,\n       NEW VARIABLE s,\n       I!X(a, b) == Outer = b,\n       I!Y(a, b, z) == I!X(a, b) /\\ z = a /\\ s = b\nPROVE  I!Y(r, s, r)\n",
      "ASSUME NEW VARIABLE r,\n       NEW VARIABLE s,\n       J!X == s = r,\n       J!Y(z) == J!X /\\ z = r /\\ s = r\nPROVE  J!Y(r)\n",
    ]);
  });

  it("accounts for USE and named axioms when localizing a cited theorem", () => {
    const source = String.raw`---- MODULE M ----
EXTENDS Naturals
---- MODULE Inner ----
CONSTANT C
X == C
USE X
Y == X
AXIOM A == Y
THEOREM T == A OBVIOUS
Z == X /\ Y
====
I == INSTANCE Inner WITH C <- FALSE
THEOREM I!Z BY I!T DEF I!Z, I!X, I!Y
====
`;
    const modules = getObligations([{ file: "M.tla", source }], () => undefined);
    expect(modules[1].obligations.at(-1)?.text).toBe(
      "ASSUME I!X == FALSE,\n       I!Y == I!X,\n       I!Z == I!X /\\ I!Y\nPROVE  I!T\n",
    );
  });

  it("hides 12,000 facts without losing the following theorem", () => {
    const facts = "TRUE, ".repeat(11_999);
    expect(getTexts(`USE TRUE\nHIDE ${facts}TRUE\nTHEOREM TRUE OBVIOUS`)).toEqual([
      "TRUE\n",
      "TRUE\n",
    ]);
  });

  it("leaves facts outside a module HIDE visible", () => {
    const texts = getTexts(`A == TRUE
B == FALSE
C == TRUE
USE A, B, C
HIDE A, C
THEOREM B OBVIOUS`);
    expect(texts.at(-1)).toBe("ASSUME B \nPROVE  B\n");
  });

  it("keeps earlier obligations intact when hiding definitions at module and proof scope", () => {
    const texts = getTexts(`A == TRUE
B == FALSE
USE DEF A, B
THEOREM A OBVIOUS
HIDE DEF B, A, B
THEOREM A OBVIOUS
THEOREM A
<1> USE DEF A, B
<1> HIDE DEF B
<1> QED OBVIOUS`);
    expect(texts).toEqual([
      "ASSUME A == TRUE,\n       B == FALSE\nPROVE  A\n",
      "A\n",
      "ASSUME A == TRUE\nPROVE  A\n",
    ]);
  });

  it("numbers USE and PICK obligations but counts incomplete proofs in source order", () => {
    const source = `---- MODULE Test ----
USE TRUE
THEOREM A == TRUE
<1>1. TRUE
<1>2. PICK x : x = x
  OBVIOUS
<1>3. TRUE
  OMITTED
<1> QED
  BY TRUE
THEOREM B == TRUE OBVIOUS
====
`;
    const module = getObligations([{ file: "Test.tla", source }], () => undefined)[0];
    expect(module.obligations.map((obligation) => obligation.id)).toEqual([1, 2, 3, 5, 8]);
    expect(formatSummary(module)).toBe(`---- summary of module "Test" ----
  obligations_count = 7
  missing_proofs_count = 1
  omitted_proofs_count = 1
  ---- incomplete proof of theorem at line 3, character 1 ----
    missing_proofs_count = 1
    missing_proof_1 at line 4, characters 1-10
    omitted_proofs_count = 1
    omitted_proof_1 at line 8, characters 3-9
  ====
====`);
  });

  it("keeps every prover when a pragma has 150,000 by groups", () => {
    const groups = 'by(prover:"zenon") '.repeat(150_000);
    const source = `---- MODULE Test ----\nM == TRUE (*{ ${groups}}*)\nTHEOREM TRUE BY M\n====`;
    const modules = getObligations([{ file: "Test.tla", source }], () => undefined);
    const methods = findMethods(modules[0].obligations[0]);
    expect(methods.provers).toHaveLength(150_000);
    expect(methods.provers.at(-1)).toEqual({ prover: "zenon", timeLimitMs: 10_000 });
  });

  it("keeps later declarations out of USE and theorem obligations", () => {
    expect(
      getTexts(`USE TRUE
THEOREM TRUE OBVIOUS
VARIABLE x
THEOREM x = x OBVIOUS
VARIABLE y
THEOREM x = y OBVIOUS`),
    ).toEqual([
      "TRUE\n",
      "ASSUME TRUE \nPROVE  TRUE\n",
      "ASSUME TRUE ,\n       NEW VARIABLE x\nPROVE  x = x\n",
      "ASSUME TRUE ,\n       NEW VARIABLE x,\n       NEW VARIABLE y\nPROVE  x = y\n",
    ]);
  });

  it("keeps a nested module's hypotheses out of the parent", () => {
    const modules = getObligations(
      [
        {
          file: "Test.tla",
          source: `---- MODULE Test ----
EXTENDS Naturals
THEOREM TRUE OBVIOUS
---- MODULE Child ----
VARIABLE y
THEOREM y = y OBVIOUS
====
VARIABLE x
THEOREM x = x OBVIOUS
====`,
        },
      ],
      () => undefined,
    );
    expect(modules.flatMap((module) => module.obligations.map((proof) => proof.text))).toEqual([
      "ASSUME NEW VARIABLE y\nPROVE  y = y\n",
      "TRUE\n",
      "ASSUME NEW VARIABLE y\nPROVE  y = y\n",
      "ASSUME NEW VARIABLE x\nPROVE  x = x\n",
    ]);
  });

  it("uses the same product grouping for nonfix and infix operators", () => {
    expect(
      getTexts(String.raw`THEOREM \X({0}, {1}) \times {2} OBVIOUS
THEOREM \times({0} \X {1}, {2}) OBVIOUS
THEOREM \times(({0} \X {1}), {2}) OBVIOUS
THEOREM \X(\X({0}, {1}), {2}) OBVIOUS
THEOREM (\X({0}, {1})) \times {2} OBVIOUS
THEOREM \X({0}, {1})[1] OBVIOUS`),
    ).toEqual([
      "{0} \\X {1} \\X {2}\n",
      "{0} \\X {1} \\X {2}\n",
      "({0} \\X {1}) \\X {2}\n",
      "{0} \\X {1} \\X {2}\n",
      "({0} \\X {1}) \\X {2}\n",
      "({0} \\X {1})[1]\n",
    ]);
  });

  it("keeps a bulleted conjunction together when the next operator is inline", () => {
    expect(
      getTexts(String.raw`THEOREM    /\ TRUE
           /\ FALSE
         \land TRUE OBVIOUS`),
    ).toEqual(["(/\\ TRUE\n /\\ FALSE) /\\ TRUE\n"]);
  });

  it("extends a product only when its left operand is unparenthesized", () => {
    expect(
      getTexts(String.raw`THEOREM {0} \X {1} \times {2} OBVIOUS
THEOREM ({0} \X {1}) \X {2} OBVIOUS`),
    ).toEqual(["{0} \\X {1} \\X {2}\n", "({0} \\X {1}) \\X {2}\n"]);
  });

  it("keeps every bracket after a quoted bang in operator arguments", () => {
    expect(
      getTexts(`THEOREM #(("!"), "!") OBVIOUS
THEOREM #([k |-> "!"], FALSE) OBVIOUS
THEOREM #({"!"}, {}) OBVIOUS`),
    ).toEqual(['"!" # "!"\n', '[k |-> "!"] # FALSE\n', '{"!"} # {}\n']);
  });

  it.each([
    ["<<", "{0}"],
    [">>", "{1}"],
  ])("reads !%s as a selector in an implicit proof definition", (selector, set) => {
    expect(
      getTexts(String.raw`A == {0} \X {1}
THEOREM TRUE
<1>1. f[k \in A!${selector}] == k
<1> QED OBVIOUS`),
    ).toEqual([`ASSUME f == [k \\in ${set} |-> k]\nPROVE  TRUE\n`]);
  });

  it("keeps the grouping of nonfix applications and prefix operators", () => {
    expect(
      getTexts(String.raw`THEOREM +(1, 2) * 3 = 9 OBVIOUS
THEOREM =(FALSE, FALSE) \in {} OBVIOUS
THEOREM SUBSET ({0} \ {0}) = {} OBVIOUS
THEOREM (SUBSET {0}) \ {0} = {} OBVIOUS`),
    ).toEqual([
      "(1 + 2) * 3 = 9\n",
      "(FALSE = FALSE) \\in {}\n",
      "SUBSET ({0} \\ {0}) = {}\n",
      "(SUBSET {0}) \\ {0} = {}\n",
    ]);
  });

  it.each(["! = 1", "!.a = 0, ! = 1", "!.[1] = 0"])(
    "requires a nonempty EXCEPT path in %s",
    (update) => {
      expect(() => getTexts(`A == [[a |-> 1] EXCEPT ${update}]\nTHEOREM TRUE OBVIOUS`)).toThrow(
        'Could not parse "M.tla" successfully.',
      );
    },
  );

  it("reads keyword fields in records, record sets, selections and updates", () => {
    expect(
      getTexts(`THEOREM [TRUE |-> 1, THEOREM |-> 2].THEOREM = 2 OBVIOUS
THEOREM [CASE : {1}, FALSE : {2}] = {} OBVIOUS
THEOREM [ [LET |-> 2] EXCEPT !.LET = 1].LET = 1 OBVIOUS`),
    ).toEqual([
      "[TRUE |-> 1, THEOREM |-> 2].THEOREM = 2\n",
      "[CASE : {1}, FALSE : {2}] = {}\n",
      "[[LET |-> 2] EXCEPT !.LET = 1].LET = 1\n",
    ]);
  });

  it.each(["[_ |-> 1]", "r._", "[r EXCEPT !._ = 0]"])(
    "rejects the placeholder as a field name in %s",
    (expression) => {
      expect(() => getTexts(`CONSTANT r\nTHEOREM ${expression} = r OBVIOUS`)).toThrow(
        'Could not parse "M.tla" successfully.',
      );
    },
  );

  it("prints binary, octal and hexadecimal literals in decimal", () => {
    expect(
      getTexts(
        String.raw`THEOREM <<\b101, \o12, \hDEAD, \h20000000000001>> = <<5, 10, 57005, 9007199254740993>> OBVIOUS`,
      ),
    ).toEqual(["<<5, 10, 57005, 9007199254740993>> = <<5, 10, 57005, 9007199254740993>>\n"]);
  });

  it("keeps strings named after built-in constants in action subscripts", () => {
    expect(
      getTexts(`THEOREM WF_"TRUE"(TRUE) OBVIOUS
THEOREM SF_"BOOLEAN"(TRUE) OBVIOUS
THEOREM [TRUE]_"FALSE" OBVIOUS`),
    ).toEqual(['WF_("TRUE") (TRUE)\n', 'SF_("BOOLEAN") (TRUE)\n', '[TRUE]_"FALSE"\n']);
  });

  it("keeps the spelling of escapes in proof strings", () => {
    const texts = getTexts(
      'THEOREM <<"a\\q", "b\\400", "\\t">> = <<"a\\q", "b\\400", "\\t">> OBVIOUS',
    );
    expect(texts).toEqual(['<<"a\\q", "b\\400", "\\t">> = <<"a\\q", "b\\400", "\\t">>\n']);
  });

  it.each([
    ['Op == "===="\t ====', 13, 13],
    ['Op == "====" (*\t*) ====', 16, 13],
    ['Op == "a\tb"', 9, 6],
    ['Op == "a\\\tb"', 10, 6],
    ['Op ==\t"broken', 6, 6],
    ["Op == TRUE (*\t", 14, 11],
  ])("stops at the tab in %j and reports the last complete token", (body, tab, end) => {
    const warnings: string[] = [];
    expect(() =>
      getObligations(
        [{ file: "Test.tla", source: `---- MODULE Test ----\n${body}\n====` }],
        () => undefined,
        {
          onWarning: (warning) => {
            if (warning.channel === "stderr") warnings.push(warning.text);
          },
        },
      ),
    ).toThrow('Could not parse "Test.tla" successfully.');
    expect(warnings).toEqual([
      `File "Test.tla", line 2, character ${tab}\nUnexpected TAB character. TLAPS does not handle TAB characters in source files.`,
      `File "Test.tla", line 2, character ${end}\nUnexpected EOF`,
      'File "<unknown>":\nError: Could not parse "Test.tla" successfully.',
    ]);
  });

  it("keeps a recursive function reference in the second CASE arm", () => {
    const texts = getTexts(
      "f[n \\in Nat] == CASE n = 0 -> 0 [] n > 0 -> f[n-1]\nTHEOREM f[0] = 0 BY DEF f",
    );
    expect(texts[0]).toContain("n > 0 -> f[n - 1]");
  });

  it("prints an @ that no earlier step defines", () => {
    const texts = getTexts(
      [
        "VARIABLE x",
        "THEOREM x = 1",
        "<1>1. TRUE",
        "  OBVIOUS",
        "<1>2. @ = x",
        "  OBVIOUS",
        "<1>3. QED",
        "  OBVIOUS",
      ].join("\n"),
    );
    expect(texts).toEqual([
      "ASSUME NEW VARIABLE x\nPROVE  x = 1\n",
      "ASSUME NEW VARIABLE x\nPROVE  TRUE\n",
      "ASSUME NEW VARIABLE x\nPROVE  @ = x\n",
    ]);
  });

  it("prints and selects the label of a nested ASSUME/PROVE", () => {
    const texts = getTexts(
      [
        "CONSTANT c",
        "THEOREM T == ASSUME a :: ASSUME c = 1 PROVE c > 0 PROVE TRUE",
        "  OBVIOUS",
        "THEOREM U == TRUE",
        "  BY T!a",
      ].join("\n"),
    );
    expect(texts).toEqual([
      "ASSUME NEW CONSTANT c,\n       a::ASSUME c = 1 \n          PROVE  c > 0 \nPROVE  TRUE\n",
      "ASSUME NEW CONSTANT c,\n       ASSUME c = 1 \n       PROVE  c > 0 \nPROVE  TRUE\n",
      "ASSUME NEW CONSTANT c\nPROVE  ASSUME c = 1 \n       PROVE  c > 0\n",
    ]);
  });

  it("reads a label of an earlier step, as in <1>1!e", () => {
    const texts = getTexts(
      [
        "CONSTANT A, B",
        "THEOREM A /\\ B => A",
        "<1>1. e :: (A /\\ B => A)",
        "  OBVIOUS",
        "<1>2. <1>1!e",
        "  BY <1>1",
        "<1>3. \\A x : g(x) :: x = x",
        "  OBVIOUS",
        "<1>4. <1>3!g(A)",
        "  BY <1>3",
        "<1> QED",
        "  BY <1>1!e",
      ].join("\n"),
    );
    const constants = "ASSUME NEW CONSTANT A,\n       NEW CONSTANT B";
    expect(texts).toEqual([
      `${constants},\n       A /\\ B => A \nPROVE  A /\\ B => A\n`,
      `${constants}\nPROVE  A /\\ B => A\n`,
      `${constants}\nPROVE  e::(A /\\ B => A)\n`,
      `${constants},\n       <1>1 \nPROVE  A /\\ B => A\n`,
      `${constants}\nPROVE  <1>1\n`,
      `${constants}\nPROVE  \\A x : (g(x):: x = x)\n`,
      `${constants},\n       <1>3 \nPROVE  A = A\n`,
      `${constants}\nPROVE  <1>3\n`,
    ]);
  });

  it("rejects a label that an earlier step lacks, as tlapm does", () => {
    expect(() =>
      getTexts(
        "CONSTANT A\nTHEOREM A => A\n<1>1. e :: A => A\n  OBVIOUS\n<1>2. <1>1!g\n  OBVIOUS\n<1> QED\n  BY <1>1",
      ),
    ).toThrow("Could not resolve subexpression reference");
  });
});

describe("levels match tlapm", () => {
  it.each([
    { parameter: "x", level: 2 },
    { parameter: "z", level: 0 },
  ])("gives \\A x : LET Op($parameter) == x IN Op(v') level $level", (levelCase) => {
    const expression: Expr = {
      kind: "Quant",
      quantifier: "Forall",
      bounds: [{ name: "x", level: "Constant", domain: { kind: "NoDomain" } }],
      body: {
        kind: "Let",
        definitions: [
          {
            kind: "Operator",
            name: "Op",
            body: {
              kind: "Lambda",
              params: [{ name: levelCase.parameter, shape: 0 }],
              body: { kind: "Ix", index: 2 },
            },
          },
        ],
        body: {
          kind: "Apply",
          operator: { kind: "Ix", index: 1 },
          args: [
            {
              kind: "Apply",
              operator: { kind: "Internal", builtin: "Prime" },
              args: [{ kind: "Ix", index: 3 }],
            },
          ],
        },
      },
    };
    const scope = adjoinAll(undefined, [{ kind: "Flex", name: "v" }]);
    expect(getExprLevel(scope, expression)).toBe(levelCase.level);
  });
});

describe("normalized sequents", () => {
  const number: Expr = { kind: "Num", integer: "1", fraction: "" };
  const getFact = (expression: Expr): Hyp => ({
    kind: "Fact",
    expression,
    visibility: "Visible",
    time: "Always",
  });
  const instanceFact = getFact({
    kind: "Let",
    definitions: [
      { kind: "Instance", name: "I", instance: { args: [], module: "M", substitutions: [] } },
    ],
    body: number,
  });
  const session = createPrepSession();
  const normalize = (context: Hyp[]) =>
    normalizeExpand(
      { sequent: { context, active: number } },
      session,
      { frontends: new Set(), provers: [], isEnabledAxiomsSound: true },
      () => {},
      true,
    );

  it("expands every hypothesis before it normalizes one, as tlapm does", () => {
    const definition: Hyp = {
      kind: "Defn",
      definition: {
        kind: "Operator",
        name: "F",
        body: { kind: "Lambda", params: [{ name: "a", shape: 0 }], body: { kind: "Ix", index: 1 } },
      },
      whereDefined: "User",
      visibility: "Visible",
      isLocal: false,
    };
    const wrongCall = getFact({
      kind: "Apply",
      operator: { kind: "Ix", index: 2 },
      args: [number, number],
    });
    expect(() => normalize([definition, instanceFact, wrongCall])).toThrow("Arity mismatch");
  });

  it("keeps nothing from a sequent that it couldn't normalize", () => {
    const facts = ["2", "3", "4"].map((integer) => getFact({ kind: "Num", integer, fraction: "" }));
    normalize(facts);
    expect(() => normalize([facts[0], getFact(number), instanceFact])).toThrow("INSTANCE");
    expect(normalize(facts).context).toEqual(facts);
  });
});

describe("pruned obligations", () => {
  const getPruned = (body: string) =>
    getObligations(
      [{ file: "M.tla", source: `---- MODULE M ----\n${body}\n====\n` }],
      () => undefined,
      { isContextPruned: true },
    )[0].obligations.map((obligation) => obligation.sequent);

  it("keeps only the definitions and constants that the goal and its facts reach", () => {
    const [sequent] = getPruned(
      "CONSTANTS a, b\nA == a\nB == b\nC == A\nTHEOREM C = a BY DEF C, A",
    );
    expect(
      sequent.context.map((hyp) => (hyp.kind === "Defn" ? hyp.definition.name : hyp.kind)),
    ).toEqual(["Fresh", "A", "C"]);
  });

  it("states a goal that a fact states as TRUE", () => {
    const [sequent] = getPruned("CONSTANT a\nTHEOREM ASSUME a = 1 PROVE a = 1 OBVIOUS");
    expect(sequent.context).toEqual([]);
  });

  it("keeps a goal that a fact doesn't state", () => {
    const [sequent] = getPruned("CONSTANT a\nTHEOREM ASSUME a = 2 PROVE a = 1 OBVIOUS");
    expect(sequent.context.length).toBeGreaterThan(0);
  });

  it("states no obligation for a citation that a fact states or for a method's name", () => {
    const sequents = getPruned(
      [
        "CONSTANT a",
        'Method == TRUE (*{ by (prover:"smt3") }*)',
        "Named == TRUE",
        "THEOREM ASSUME a = 1 PROVE a # 2",
        "<1>1. a \\in {1}",
        "  OBVIOUS",
        "<1> QED",
        "  BY <1>1, a = 1, Method, Named",
      ].join("\n"),
    );
    expect(sequents).toHaveLength(2);
  });

  it("states an obligation for a citation that no fact states", () => {
    const sequents = getPruned("CONSTANT a\nTHEOREM ASSUME a = 2 PROVE a # 3\n  BY a = 1");
    expect(sequents.map((sequent) => sequent.context.length > 0)).toEqual([true, true]);
  });
});

describe("context maps", () => {
  const getMap = (names: string[]) =>
    createContextMap(0, (depth, hyp: Hyp): [number, Hyp] => {
      if (hyp.kind === "Fresh") names.push(hyp.name);
      return [depth + 1, hyp];
    });

  it("maps only the part of a context after the prefix it shares with the one before", () => {
    const names: string[] = [];
    const map = getMap(names);
    const first = getFresh("a", "Constant");
    map([first, getFresh("b", "Constant")]);
    expect(map([first, getFresh("c", "Constant")]).state).toBe(2);
    expect(names).toEqual(["a", "b", "c"]);
  });

  it("forgets a context once it maps another, so it holds one context at a time", () => {
    const names: string[] = [];
    const map = getMap(names);
    const first = getFresh("a", "Constant");
    const second = getFresh("b", "Constant");
    map([first, second]);
    map([first, getFresh("c", "Constant")]);
    map([first, second]);
    expect(names).toEqual(["a", "b", "c", "b"]);
  });
});
