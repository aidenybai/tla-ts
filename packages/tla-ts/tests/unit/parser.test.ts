import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { check, parseModule, TlaSyntaxError, type Module } from "../../src";

const SOURCE = `---- MODULE Ranges ----
EXTENDS Naturals, TLC
VARIABLE x
Init == x = 0
Next == x' = x
IfError == IF x THEN 1 ELSE 2
DomainError == DOMAIN x
FieldError == [a |-> 1, b |-> 2].c
AndError == /\\ x = 0
            /\\ x
ChooseError == CHOOSE n \\in {} : TRUE
InfixError == (x + 1) \\cup {(2)}
Paren == (x = 0)
====`;

const describeRange = (location: Module["definitions"][number]["location"]) => {
  const range = location.range;
  return (
    range &&
    `line ${range.start.line}, col ${range.start.column} to line ${range.end.line}, col ${range.end.column} of module ${range.module}`
  );
};

describe("parseModule records ranges like SANY", () => {
  const definitions = new Map(
    parseModule(SOURCE).definitions.map((definition) => [definition.name, definition]),
  );

  it.each([
    ["Init", "line 4, col 9 to line 4, col 13 of module Ranges"],
    ["IfError", "line 6, col 12 to line 6, col 29 of module Ranges"],
    ["DomainError", "line 7, col 16 to line 7, col 23 of module Ranges"],
    ["FieldError", "line 8, col 15 to line 8, col 34 of module Ranges"],
    ["AndError", "line 9, col 13 to line 10, col 16 of module Ranges"],
    ["ChooseError", "line 11, col 16 to line 11, col 37 of module Ranges"],
    ["InfixError", "line 12, col 15 to line 12, col 32 of module Ranges"],
    ["Paren", "line 13, col 11 to line 13, col 15 of module Ranges"],
  ])("ends the body of %s where TLC does", (name, range) => {
    expect(describeRange(definitions.get(name)?.body.location ?? { line: 0, column: 0 })).toBe(
      range,
    );
  });

  it("counts tab stops inside and after a multiline comment", () => {
    const module = parseModule(
      "---- MODULE TabStops ----\n\tStart\t==\tTRUE\n(*\t\n\t*)\tEnd\t== FALSE\n====",
    );
    expect(module.definitions.map((definition) => describeRange(definition.location))).toEqual([
      "line 2, col 9 to line 2, col 28 of module TabStops",
      "line 4, col 17 to line 4, col 32 of module TabStops",
    ]);
  });

  it("covers a definition from its name to the end of its body", () => {
    expect(describeRange(definitions.get("AndError")?.location ?? { line: 0, column: 0 })).toBe(
      "line 9, col 1 to line 10, col 16 of module Ranges",
    );
  });

  it("ends each conjunct of a bulleted list at its last token", () => {
    const body = definitions.get("AndError")?.body;
    expect(
      body?.kind === "And" && body.operands.map((operand) => describeRange(operand.location)),
    ).toEqual([
      "line 9, col 16 to line 9, col 20 of module Ranges",
      "line 10, col 16 to line 10, col 16 of module Ranges",
    ]);
  });
});

describe("parseModule reads operators like SANY", () => {
  it.each([
    '"ASSUME" TRUE',
    '"USE" TRUE',
    '"VARIABLE" x',
    'x "^+" == TRUE',
    'F == TRUE\nTHEOREM F!":" OBVIOUS',
  ])("rejects a string in place of syntax in %j", (body) => {
    expect(() => parseModule(`---- MODULE M ----\n${body}\n====`)).toThrow(TlaSyntaxError);
  });

  it.each(["-.(1)", "+(1, 2)", "+ (1, 2)"])(
    "reads %s as an argument that applies the operator",
    (argument) => {
      const module = parseModule(`---- MODULE M ----\nF(a, b) == a\nX == F(${argument}, 2)\n====`);
      const body = module.definitions.find((definition) => definition.name === "X")?.body;
      expect(body?.kind === "Apply" && body.args[0].kind).toBe("Apply");
    },
  );

  it("reads a backslash word as the longest operator it starts with", () => {
    const module = parseModule(
      "---- MODULE M ----\nF(S, used) == S\\used\nG(S) == 1 \\inS\nH(S, T) == S \\capT\n====",
    );
    expect(
      module.definitions.map((definition) =>
        definition.body.kind === "Apply" ? definition.body.operator : definition.body.kind,
      ),
    ).toEqual(["\\", "\\in", "\\cap"]);
  });

  it("reads \\intersectT as intersection with T, even though \\in is also an operator", () => {
    const module = parseModule("---- MODULE M ----\nF(S, T) == S \\intersectT\n====");
    expect(module.definitions[0].body).toMatchObject({
      kind: "Apply",
      operator: "\\cap",
      args: [{ name: "S" }, { name: "T" }],
    });
  });

  it("keeps the digits and underscores before the first letter in an identifier", () => {
    const module = parseModule("---- MODULE M ----\nF(1_A, _1x_0) == <<1_A, _1x_0>>\n====");
    expect(module.definitions[0].body).toMatchObject({
      kind: "Tuple",
      elements: [{ name: "1_A" }, { name: "_1x_0" }],
    });
  });

  const INNER = "---- MODULE Inner ----\nVARIABLE x\nFoo == x\n====\nM(x) == INSTANCE Inner";

  it.each(["7 * -2", "7 \\div -2", "2 ^ -1", "<<1>> \\o -1"])(
    "rejects a negation after an operator that binds tighter in %s",
    (expression) => {
      expect(() => parseModule(`---- MODULE M ----\nA == ${expression}\n====`)).toThrow(
        TlaSyntaxError,
      );
    },
  );

  it.each([
    "p[i \\in 1]",
    "p[i, j \\in 1]",
    "p[TRUE \\in 1]",
    "p[<<1, 2>> \\in 1]",
    "[<<i + 1>> \\in {} -> 3]",
    "p[i \\in 1 |-> 2]",
    "p[i, j \\in 1 |-> 2]",
    "p'[<<i, j>> \\in 1 |-> 2]",
  ])(
    "rejects %s, whose bound SANY's SBracketCases takes for a function constructor's",
    (expression) => {
      expect(() =>
        parseModule(`---- MODULE M ----\nCONSTANTS p, i, j\nA == ${expression}\n====`),
      ).toThrow(TlaSyntaxError);
    },
  );

  it.each([
    "p[(i \\in 1)]",
    "p[1, i \\in 1]",
    "p[i + 1 \\in 1]",
    "p[<<i, @>> \\in 1]",
    "[<<>> \\in {} |-> 3]",
  ])(
    "reads %s, which SANY's SBracketCases doesn't take for a function constructor",
    (expression) => {
      expect(() =>
        parseModule(`---- MODULE M ----\nCONSTANTS p, i, j\nA == ${expression}\n====`),
      ).not.toThrow();
    },
  );

  it.each(["7 + -2", "7 - -2", "7 % -2", "1 .. -2", "-7 \\div 2"])(
    "reads a negation after an operator that binds looser in %s",
    (expression) => {
      expect(() => parseModule(`---- MODULE M ----\nA == ${expression}\n====`)).not.toThrow();
    },
  );

  it.each(["UNION a \\cup b", "DOMAIN a .. b", "- a \\X b", "[]a = b", "<>a \\cdot b", "[]a'"])(
    "rejects an operator after the operand of a prefix operator it overlaps in %s",
    (expression) => {
      expect(() =>
        parseModule(`---- MODULE M ----\nCONSTANTS a, b\nA == ${expression}\n====`),
      ).toThrow(TlaSyntaxError);
    },
  );

  it.each([
    ["SUBSET 0..2", "SUBSET"],
    ["SUBSET a + b", "SUBSET"],
    ["DOMAIN a \\o b", "DOMAIN"],
    ["SUBSET a ^ b", "SUBSET"],
    ["~a = b", "~"],
  ])("groups %s under %s as SANY does", (expression, operator) => {
    const definition = parseModule(
      `---- MODULE M ----\nCONSTANTS a, b\nA == ${expression}\n====`,
    ).definitions.find((item) => item.name === "A");
    expect(definition?.body).toMatchObject({ kind: "Apply", operator });
  });

  it.each([
    ["G(2)) = {1}", true],
    ["g[2]) = {1}", true],
    ["G(2)) = {2}", false],
  ])(
    "applies a prefix operator that ends a line of arguments to %s on the next line",
    async (rest, isHolding) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals\nF(a, b) == b\nG(a) == <<a>>\ng == [n \\in 1..2 |-> <<n>>]\nASSUME F(1, DOMAIN\n  ${rest}\n====`,
        config: "",
      });
      expect(result.status === "success").toBe(isHolding);
    },
  );

  it.each(["(2\n   + 3)", "[a |->\n   2].a", "{1,\n2}"])(
    "ends a conjunct at a token left of its bullet inside %j as SANY does",
    (operand) => {
      expect(() => parseModule(`---- MODULE M ----\nE == /\\ 1 = ${operand}\n====`)).toThrow(
        TlaSyntaxError,
      );
    },
  );

  it("rejects a field name left of its bullet as SANY does", () => {
    expect(() => parseModule("---- MODULE M ----\nA ==\n  /\\ c .\n g\n====")).toThrow(
      TlaSyntaxError,
    );
    expect(
      parseModule("---- MODULE M ----\nA ==\n  /\\ c\n .g\n====").definitions[0].body,
    ).toMatchObject({ kind: "FieldAccess", field: "g" });
  });

  it.each([
    ["a \\in L:: b /\\ c", true],
    ["~ L:: a /\\ b", true],
    ["a * L:: b + (c * d)", true],
    ["a /\\ L:: b \\in c", false],
    ["a = L:: b /\\ (c * d)", false],
  ])(
    "rejects a label in %s only if removing it would change the parse, as SANY does",
    (expression, isRejected) => {
      const parse = () =>
        parseModule(`---- MODULE M ----\nCONSTANTS a, b, c, d\nA == ${expression}\n====`);
      if (isRejected) expect(parse).toThrow(TlaSyntaxError);
      else expect(parse).not.toThrow();
    },
  );

  it.each(["{a \\in b /\\ c}", "{a \\in b /\\ c, c}"])(
    "reads the first element of %s as (a \\in b) /\\ c, as the grammar and tlapm do",
    (expression) => {
      const definition = parseModule(
        `---- MODULE M ----\nCONSTANTS a, b, c\nA == ${expression}\n====`,
      ).definitions.find((item) => item.name === "A");
      const body = definition?.body;
      expect(body?.kind === "SetEnumeration" && body.elements[0]).toMatchObject({
        kind: "And",
        operands: [
          { kind: "Apply", operator: "\\in", args: [{ name: "a" }, { name: "b" }] },
          { name: "c" },
        ],
      });
    },
  );

  it.each(["{a \\in b # TRUE}", "{a \\in b = b}"])(
    "reads the whole expression after the \\in of %s as its set as SANY does",
    (expression) => {
      const definition = parseModule(
        `---- MODULE M ----\nCONSTANTS a, b\nA == ${expression}\n====`,
      ).definitions.find((item) => item.name === "A");
      expect(definition?.body).toMatchObject({
        kind: "SetEnumeration",
        elements: [{ kind: "Apply", operator: "\\in", args: [{ name: "a" }, { kind: "Apply" }] }],
      });
    },
  );

  it.each([
    ["{a \\in ", "}"],
    ["{a \\in b = ", "}"],
    ["{a \\in ", " = b}"],
    ["{a \\in b /\\ ", "}"],
    ["{a \\in ", " /\\ b}"],
  ])("reads each of 30 nested sets %s...%s once", (opening, closing) => {
    const expression = `${opening.repeat(30)}b${closing.repeat(30)}`;
    const definitions = parseModule(
      `---- MODULE M ----\nCONSTANTS a, b\nA == ${expression}\n====`,
    ).definitions;
    expect(definitions.at(-1)?.body.kind).toBe("SetEnumeration");
  });

  it("reads {x \\in S /\\ b : p} as a set filter over S /\\ b", () => {
    const definition = parseModule(
      "---- MODULE M ----\nCONSTANTS S, b, p\nA == {x \\in S /\\ b : p}\n====",
    ).definitions.find((item) => item.name === "A");
    expect(definition?.body).toMatchObject({
      kind: "SetFilter",
      bound: { set: { kind: "And" } },
      predicate: { name: "p" },
    });
  });

  it("reads {a, e \\in S} and {<<a, e>> \\in S} as set enumerations, which SANY rejects", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\na == TRUE\ne == FALSE\nS == {TRUE}\nASSUME {a, e \\in S} = {TRUE, FALSE}\nASSUME {a, e, a \\in S} = {TRUE, FALSE}\nASSUME {<<a, e>> \\in {<<TRUE, FALSE>>}} = {TRUE}\nASSUME {<<1, 2>> \\in {}} = {FALSE}\n====",
      config: "",
    });
    expect(result.status).toBe("success");
  });

  it("reads {e \\in S : x \\in T} as a set of all when e binds no name, which SANY rejects", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nf == <<1>>\nASSUME {1 \\in {1} : y \\in {2}} = {TRUE}\nASSUME [f EXCEPT ![1] = {@ \\in {1} : y \\in {2}}] = <<{TRUE}>>\n====",
      config: "",
    });
    expect(result.status).toBe("success");
  });

  it("evaluates the uses of @ that SANY keeps legal as TLC does", async () => {
    const result = await check({
      source: `---- MODULE M ----
EXTENDS Naturals
f == <<1>>
r == [foo |-> 1]
KeywordField == [THEN |-> 1]
StringKey == [x \\in {"@"} |-> 1]
Apply(P(_)) == P(1)
Quantified == \\A x \\in {1} : x = 1
Labeled == \\A x \\in {1} : lab(x) :: x = 1
ASSUME [f EXCEPT ![1] = @] = <<1>>
ASSUME [f EXCEPT ![1] = @ + 1] = <<2>>
ASSUME [f EXCEPT ![1] = {@ \\in {1}}] = <<{TRUE}>>
ASSUME [f EXCEPT ![1] = {@ \\in {1}, FALSE}] = <<{TRUE, FALSE}>>
ASSUME [f EXCEPT ![1] = {<<@>> \\in {<<1>>}}] = <<{TRUE}>>
ASSUME [f EXCEPT ![1] = {FALSE, @ \\in {1}}] = <<{FALSE, TRUE}>>
ASSUME [f EXCEPT ![1] = {<<0, @>> \\in {<<0, 1>>}}] = <<{TRUE}>>
ASSUME [f EXCEPT ![1] = {<<0, <<@>>>> \\in {<<0, <<1>>>>}}] = <<{TRUE}>>
ASSUME r.foo = 1
ASSUME [r EXCEPT !.foo = @ + 1] = [foo |-> 2]
ASSUME KeywordField.THEN = 1
ASSUME [KeywordField EXCEPT !.THEN = @] = KeywordField
ASSUME StringKey["@"] = 1
ASSUME [StringKey EXCEPT !["@"] = @] = StringKey
ASSUME Apply(Quantified!@)
ASSUME Apply(Labeled!lab)
====`,
      config: "",
    });
    expect(result.status).toBe("success");
  });

  it("reads a function definition with a LET in its bounds, which SANY rejects", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Naturals\nf[v \\in LET N == {1, 2} IN N] == v + 1\nD == LET g[w \\in {LET K == 3 IN K}] == w IN g[3]\nASSUME f[2] = 3 /\\ D = 3\n====",
      config: "",
    });
    expect(result.status).toBe("success");
  });

  it.each(['"a\\qb"', '"a\\ b"', '"a\rb"'])(
    "rejects the string %j that SANY's lexer stops in",
    (string) => {
      expect(() => parseModule(`---- MODULE M ----\nA == ${string}\n====`)).toThrow(TlaSyntaxError);
    },
  );

  it.each([
    ["<<>>_x", "fails on with an ArrayIndexOutOfBoundsException"],
    ["<<x' = 1, 2>>_x", "reads as <<x' = 1>>_2"],
  ])("rejects %s, which SANY %s", (action) => {
    const parse = () => parseModule(`---- MODULE M ----\nVARIABLE x\nA == ${action}\n====`);
    expect(parse).toThrow(TlaSyntaxError);
    expect(parse).toThrow("Expected a single action inside <<A>>_v at line 3, column 6");
  });

  it.each(["TRUE ⟹ FALSE", "x′"])(
    "rejects %j, which SANY's lexer has no token for",
    (expression) => {
      expect(() => parseModule(`---- MODULE M ----\nA == ${expression}\n====`)).toThrow(
        TlaSyntaxError,
      );
    },
  );

  it.each([
    ["the root module", "---- MODULE M ----\nA == 1\n"],
    ["a nested module", `---- MODULE M ----\n---- MODULE Inner ----\nA == 1\n`],
  ])("rejects %s without ====", (_value, source) => {
    expect(() => parseModule(source)).toThrow(TlaSyntaxError);
  });

  it.each([
    ["EXTENDS BY", ["BY"]],
    ["EXTENDS Naturals, IN", ["Naturals", "IN"]],
    ["EXTENDS SUBSET\nVARIABLE x", ["SUBSET"]],
    ["EXTENDS _", ["_"]],
  ])("names a module with a keyword or an underscore in %j as SANY does", (header, extendees) => {
    expect(parseModule(`---- MODULE M ----\n${header}\nA == 1\n====`).extends).toEqual(extendees);
  });

  it.each(["Op(_)) == 1", "CONSTANT _ )", "CONSTANT _ ]"])(
    "rejects %j, which declares no operator, as SANY does",
    (unit) => {
      expect(() => parseModule(`---- MODULE M ----\nA == 1\n${unit}\n====`)).toThrow(
        TlaSyntaxError,
      );
    },
  );

  it.each(["EXTENDS SUBSET", "EXTENDS THEOREM", "EXTENDS AXIOM"])(
    "rejects %j before a definition as SANY does",
    (header) => {
      expect(() => parseModule(`---- MODULE M ----\n${header}\nA == 1\n====`)).toThrow(
        TlaSyntaxError,
      );
    },
  );

  it.each(["ASSUME", "WF_", "DEF", "_"])(
    "takes %s for the first field of a record as SANY does",
    (name) => {
      const module = parseModule(`---- MODULE M ----\nA == [${name} |-> 1, b |-> 2]\n====`);
      expect(module.definitions[0].body).toMatchObject({
        kind: "Record",
        fields: [{ name }, { name: "b" }],
      });
    },
  );

  it.each(["! = 1", "!.a = 0, ! = 1", "!.[1] = 0"])(
    "requires a field or index after every EXCEPT bang in %s",
    (update) => {
      expect(() =>
        parseModule(`---- MODULE M ----\nA == [[a |-> 1] EXCEPT ${update}]\n====`),
      ).toThrow(TlaSyntaxError);
    },
  );

  it("selects a field named with an underscore as SANY does", () => {
    const module = parseModule("---- MODULE M ----\nA(r) == [r EXCEPT !._ = r._]\n====");
    expect(module.definitions[0].body).toMatchObject({
      kind: "Except",
      updates: [
        { path: [{ kind: "Field", name: "_" }], value: { kind: "FieldAccess", field: "_" } },
      ],
    });
  });

  it("rejects a keyword for a later field of a record as SANY does", () => {
    expect(() => parseModule("---- MODULE M ----\nA == [a |-> 1, IN |-> 2]\n====")).toThrow(
      TlaSyntaxError,
    );
  });

  it.each(["_ == 1", "VARIABLE _", "A == \\A _ \\in {} : TRUE", "A == __", "A == 1_2"])(
    "rejects a name without a letter in %j as SANY does",
    (unit) => {
      expect(() => parseModule(`---- MODULE M ----\n${unit}\n====`)).toThrow(TlaSyntaxError);
    },
  );

  it("reads underscores as the placeholders of operator parameters", () => {
    const module = parseModule("---- MODULE M ----\nCONSTANT F(_, _), _ + _\nG(H(_)) == 1\n====");
    expect(module.constants.map((constant) => [constant.name, constant.arity])).toEqual([
      ["F", 2],
      ["+", 2],
    ]);
  });

  it("substitutes an operator of a parameterized instance without the instance's arguments", () => {
    expect(() =>
      parseModule(
        `---- MODULE M ----\n${INNER}\n---- MODULE N ----\nCONSTANT Op(_)\n====\nN1 == INSTANCE N WITH Op <- M!Foo\n====`,
      ),
    ).not.toThrow();
  });

  it("cites an operator of a parameterized instance in a DEF clause without arguments", () => {
    const module = parseModule(
      `---- MODULE M ----\n${INNER}\nTHEOREM M(1)!Foo = M(1)!Foo\nBY DEF M!Foo\n====`,
    );
    const proof = module.theorems[0].proof;
    expect(proof?.kind === "By" && proof.defs).toMatchObject([{ name: "M!Foo" }]);
  });
});

describe("parseModule reads proofs like SANY", () => {
  const parseProof = (proof: string) =>
    parseModule(`---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\n${proof}\n====`);

  const getStepNames = (module: Module) => {
    const proof = module.theorems[0].proof;
    return proof?.kind === "Steps" ? proof.steps.map((step) => step.name) : [];
  };

  it("ends a proof where the next definition starts", () => {
    const module = parseProof(
      "THEOREM T == x = 0\n<1>a. x = 0\n  BY DEF T\n<1> QED BY <1>a DEF T\n\na|b == a + b",
    );
    expect(module.definitions.map((definition) => definition.name)).toEqual(["T", "|"]);
  });

  it("reads a fact that starts with a parenthesis at the start of a line", () => {
    const module = parseProof("THEOREM T == x # 0\nBY (x # 0) <=> ~(x = 0), x > 0 DEF T");
    const proof = module.theorems[0].proof;
    expect(proof?.kind === "By" && [proof.facts.length, proof.defs.length]).toEqual([2, 1]);
  });

  it("names steps by their level, filling in <*> and dropping leading zeros", () => {
    const module = parseProof("THEOREM x = 0\n<01>a. x = 0\n<1>b. x = 0\n  BY <*>a\n<*> QED");
    const proof = module.theorems[0].proof;
    const fact = proof?.kind === "Steps" ? proof.steps[1].proof : undefined;
    expect(getStepNames(module)).toEqual(["<1>a", "<1>b", undefined]);
    expect(fact?.kind === "By" && fact.facts).toMatchObject([{ name: "<1>a" }]);
  });

  it("reads parts of a step as facts", () => {
    const module = parseProof(
      "THEOREM x = 0\n<1>1. x = 0 /\\ x = 0\n<1>2. x = 0\n  BY <1>1!1, <1>1!2\n<1> QED",
    );
    expect(getStepNames(module)).toEqual(["<1>1", "<1>2", undefined]);
  });

  it("reads ASSUME PROVE statements and every kind of step", () => {
    const module = parseProof(
      [
        "THEOREM ASSUME NEW S, NEW P(_), CONSTANT c \\in S, STATE f PROVE \\A s \\in S : P(s)",
        "<1> SUFFICES ASSUME NEW s \\in S PROVE P(s) OBVIOUS",
        "<1> DEFINE Q(y) == P(y)",
        "<1>1. CASE s = c",
        "  <2> PICK t \\in S : t = s OBVIOUS",
        "  <2> QED OBVIOUS",
        "<1> USE ONLY <1>1 DEF Q",
        "<1> HIDE <1>1",
        "<1> TAKE y \\in S",
        "<1> WITNESS c",
        "<1> HAVE TRUE",
        "<1> QED OMITTED",
      ].join("\n"),
    );
    const proof = module.theorems[0].proof;
    expect(proof?.kind === "Steps" && proof.steps.map((step) => step.body.kind)).toEqual([
      "Assert",
      "Define",
      "Case",
      "Use",
      "Hide",
      "Take",
      "Witness",
      "Have",
      "Qed",
    ]);
  });

  it("cites a definition in a DEF clause once the NEW symbol of that name is out of scope", () => {
    const module = parseProof(
      [
        "THEOREM ASSUME ASSUME NEW h PROVE TRUE PROVE TRUE",
        "<1>1. ASSUME NEW g PROVE TRUE OBVIOUS",
        "<1> DEFINE h == 1",
        "<1> DEFINE g == 2",
        "<1> QED BY DEF h, g",
      ].join("\n"),
    );
    const proof = module.theorems[0].proof;
    const qed = proof?.kind === "Steps" ? proof.steps[3].proof : undefined;
    expect(qed?.kind === "By" && qed.defs).toMatchObject([{ name: "h" }, { name: "g" }]);
  });

  it.each([
    ["a QED step at another level", "THEOREM TRUE\n<2>1. TRUE\n<1> QED"],
    ["a proof of a step that takes none", "THEOREM TRUE\n<1> HAVE TRUE OBVIOUS\n<1> QED"],
    ["a step number outside a proof", "THEOREM <1>1"],
    ["a proof without a QED step", "THEOREM TRUE\n<1>1. TRUE"],
    ["a bounded NEW operator", "THEOREM ASSUME NEW P(_) \\in {} PROVE TRUE"],
  ])("rejects %s", (_value, proof) => {
    expect(() => parseProof(proof)).toThrow(TlaSyntaxError);
  });
});

describe("parseModule reads a location derived from a node's as SANY places the node", () => {
  const source = readFileSync(
    join(import.meta.dirname, "../fixtures/xml-export/Numbered.tla"),
    "utf8",
  );
  const sum = parseModule(source).definitions.find((definition) => definition.name === "Sum");
  const body = sum?.kind === "Operator" ? sum.body : undefined;
  const otherwise = body?.kind === "If" ? body.alternative : undefined;

  it("reads the node's range as SANY's", () => {
    expect(describeRange(body?.location ?? { line: 0, column: 0 })).toBe(
      "line 5, col 11 to line 5, col 45 of module Numbered",
    );
    expect(describeRange(otherwise?.location ?? { line: 0, column: 0 })).toBe(
      "line 5, col 32 to line 5, col 45 of module Numbered",
    );
  });

  it("reads the line, the column, and the start of the derived location as the node's", () => {
    const location = otherwise?.location;
    const range = location?.range;
    const derived = location && range && { ...location, range: { ...range, end: range.start } };
    expect([derived?.line, derived?.column]).toEqual([location?.line, location?.column]);
    expect([derived?.line, derived?.column]).toEqual([5, 34]);
    expect(describeRange(derived ?? { line: 0, column: 0 })).toBe(
      "line 5, col 32 to line 5, col 32 of module Numbered",
    );
  });
});
