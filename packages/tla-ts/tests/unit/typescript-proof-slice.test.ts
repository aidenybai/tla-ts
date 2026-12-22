import { describe, expect, it } from "vite-plus/test";
import { getObligations } from "../../src/obligations";
import { proveObligations } from "../../src/prover/prove";
import { TLAPM_LIBRARY } from "../../src/prover/tlapm-library";
import { getSlice } from "../../src/typescript/spec/proof-slice";

const DEFINITIONS = `---- MODULE Definitions ----
EXTENDS Integers, Sequences
RECURSIVE Fact(_)
Fact(n) == IF n = 0 THEN 1 ELSE n * Fact(n - 1)
RECURSIVE Loop(_)
Loop(x) == Loop(x) + 1
RECURSIVE Sum(_)
Sum(s) == LET Rest(t) == Sum(Tail(t)) IN IF s = <<>> THEN 0 ELSE Head(s) + Rest(s)
Twice(F(_), x) == F(F(x))
RECURSIVE Deep(_)
Deep(n) == IF n = 0 THEN 0 ELSE Twice(LAMBDA k : Deep(k), n - 1)
====
`;

const getDefinitions = () =>
  getSlice([{ name: "Definitions", text: DEFINITIONS }], {
    roots: ["Fact", "Loop", "Sum", "Deep"],
    isCut: () => false,
    replaced: new Map(),
  });

const getStatuses = async (theorem: string) => {
  const source = [
    "---- MODULE Recursion ----",
    "EXTENDS Integers, Sequences, TLAPS",
    ...getDefinitions().units,
    theorem,
    "====",
  ].join("\n");
  const obligations = getObligations(
    [{ file: "Recursion.tla", source }],
    (name) => {
      const text = TLAPM_LIBRARY.get(name);
      return text === undefined ? undefined : { file: `${name}.tla`, source: text };
    },
    { isRecursionOpaque: true },
  ).flatMap((result) => result.obligations);
  const reports = await proveObligations(obligations, { isProofOmitted: true });
  return reports.map((report) => report.obligation.status).filter((status) => status !== "trivial");
};

describe("proof slices of recursive operators", () => {
  it("unfolds a recursive operator only on the domain where its recursion finishes", () => {
    const units = getDefinitions().units;
    expect(units).toContain("JsBody_Fact(n) == IF n = 0 THEN 1 ELSE n * Fact(n - 1)");
    expect(units).toContain(
      "AXIOM\nJsUnfold_Fact == \\A n : JsDomain_Fact(n) => Fact(n) = JsBody_Fact(n)",
    );
    expect(units).toContain("JsPremise_Fact(n) == ~n = 0 => JsDomain_Fact(n - 1)");
    expect(units).toContain("AXIOM\nJsEnter_Fact == \\A n : JsPremise_Fact(n) => JsDomain_Fact(n)");
  });

  it("requires the domain of a call that a LET operator makes wherever the body applies it", () => {
    expect(getDefinitions().units).toContain(
      [
        "JsPremise_Sum(s) ==",
        "  LET Rest(t) == Sum(Tail(t))",
        "      JsDefined_Rest(t) == JsDomain_Sum(Tail(t))",
        "  IN  ~s = <<>> => JsDefined_Rest(s)",
      ].join("\n"),
    );
  });

  it("leaves a call that a LAMBDA passes to another operator outside the domain", () => {
    expect(getDefinitions().units).toContain("JsPremise_Deep(n) == ~n = 0 => FALSE");
  });

  it("proves a recursive operator's value through its domain", async () => {
    expect(
      await getStatuses(`THEOREM Fact(1) = 1
  <1>0. JsDomain_Fact(0) BY SMT, JsEnter_Fact DEF JsPremise_Fact
  <1>1. JsDomain_Fact(1) BY SMT, <1>0, JsEnter_Fact DEF JsPremise_Fact
  <1>2. Fact(0) = 1 BY SMT, <1>0, JsUnfold_Fact DEF JsBody_Fact
  <1> QED BY SMT, <1>1, <1>2, JsUnfold_Fact DEF JsBody_Fact`),
    ).toEqual(["proved", "proved", "proved", "proved"]);
  });

  it("can't unfold a recursive operator outside its domain", async () => {
    expect(await getStatuses("THEOREM Fact(1) = 1 BY SMT, JsUnfold_Fact DEF JsBody_Fact")).toEqual([
      "failed",
    ]);
  });

  it("can't prove FALSE from a recursion that never finishes", async () => {
    expect(
      await getStatuses(
        "THEOREM FALSE BY SMT, JsUnfold_Loop, JsEnter_Loop DEF JsBody_Loop, JsPremise_Loop",
      ),
    ).toEqual(["failed"]);
  });
});

describe("proof slices of replaced constants", () => {
  it("forwards a replaced constant's arguments to its replacement", () => {
    const slice = getSlice(
      [
        {
          name: "Hooks",
          text: "---- MODULE Hooks ----\nCONSTANT Slots(_, _)\nStubSlots(a, b) == a\nUse == Slots(1, 2)\n====\n",
        },
      ],
      {
        roots: ["Use"],
        isCut: () => false,
        replaced: new Map([["Slots", "StubSlots"]]),
      },
    );
    expect(slice.units).toEqual([
      "StubSlots(a, b) == a",
      "Slots(p1, p2) == StubSlots(p1, p2)",
      "Use == Slots(1, 2)",
    ]);
  });

  it("calls the operator that the config gives a hook, and the program's own where it gives none", () => {
    const source = [
      "---- MODULE ESHooks ----",
      "CONSTANTS CallBuiltin(_, _), HostTimeZone(_)",
      "ModelCallBuiltin(s, f) == s",
      "Use(s) == CallBuiltin(HostTimeZone(s), 1)",
      "====",
    ].join("\n");
    const slice = getSlice(
      [
        { name: "ESHooks", text: source },
        {
          name: "ProgramCode",
          text: "---- MODULE ProgramCode ----\nProgramHostTimeZone(s) == s\n====\n",
        },
      ],
      {
        roots: ["Use"],
        isCut: () => false,
        replaced: new Map([["CallBuiltin", "ModelCallBuiltin"]]),
      },
    );
    expect(slice.units).toContain("Use(s) == ModelCallBuiltin(ProgramHostTimeZone(s), 1)");
  });
});

describe("proof slices of records", () => {
  it("writes the fields in the order that a value prints them", () => {
    const slice = getSlice(
      [
        {
          name: "Records",
          text: "---- MODULE Records ----\nPair(x) == [second |-> x, first |-> [b |-> 1, a |-> 2]]\n====\n",
        },
      ],
      { roots: ["Pair"], isCut: () => false, replaced: new Map() },
    );
    expect(slice.units).toEqual(["Pair(x) == [first |-> [a |-> 2, b |-> 1], second |-> x]"]);
  });
});
