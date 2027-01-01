import { describe, expect, it } from "vite-plus/test";
import { TlaProverError } from "../../src/errors";
import { getObligations } from "../../src/obligations";
import { encodeForBackend, proveObligations } from "../../src/prover/prove";

const getCitingObligation = (theorem: string[], library: string[] = [], extended = "Naturals") => {
  const source = [
    "---- MODULE M ----",
    `EXTENDS ${extended}`,
    'PTL == TRUE (*{ by (prover: "ls4") }*)',
    'ExpandENABLED == TRUE (*{ by (prover: "expandenabled") }*)',
    "VARIABLE x",
    "vars == <<x>>",
    "Init == x = 0",
    "Next == x' = x + 1",
    "Spec == Init /\\ [][Next]_vars /\\ WF_vars(Next)",
    "Inv == x \\in Nat",
    ...theorem,
    "====",
  ].join("\n");
  const obligations = getObligations([{ file: "M.tla", source }], (name) =>
    name === "Library"
      ? { file: "Library.tla", source: ["---- MODULE Library ----", ...library, "===="].join("\n") }
      : undefined,
  ).flatMap((module) => module.obligations);
  const cited = obligations.find((obligation) => obligation.text.includes("PTL \nPROVE"));
  if (!cited) throw new Error("expected an obligation that cites PTL");
  return cited;
};

const getInput = (theorem: string[]) =>
  encodeForBackend(getCitingObligation(theorem), "ls4", { caseErrors: 0 });

const getVerdict = async (theorem: string[], library?: string[], extended?: string) => {
  const [report] = await proveObligations([getCitingObligation(theorem, library, extended)], {});
  const attempt = report.attempts.find((innerAttempt) => innerAttempt.method.prover === "ls4");
  return attempt?.kind === "decided" ? attempt.verdict : attempt?.kind;
};

const INDUCTION = [
  "THEOREM Spec => []Inv",
  "<1>1. Init => Inv",
  "  BY DEF Init, Inv",
  "<1>2. Inv /\\ [Next]_vars => Inv'",
  "  BY DEF Inv, Next, vars",
  "<1>. QED  BY <1>1, <1>2, PTL DEF Spec",
];

describe("PTL backend matches tlapm with LS4", () => {
  it("prints the LS4 input tlapm sends, with its atom names", () => {
    expect(getInput(INDUCTION)).toBe(
      "not (((always (h8828a -> h2f89a)) & (always ((h2f89a & (hfc35e | h18388)) -> (next h2f89a))) & (always (cc | ~ cc)) -> (((h8828a & (always (hfc35e | h18388))) & ((sometime (always hc5714)) -> (always (sometime (hfc35e & (~ h18388)))))) -> (always h2f89a))))",
    );
  });

  it("proves an invariant by induction", async () => {
    expect(await getVerdict(INDUCTION)).toBe("unsat");
  });

  it("fails an induction without its base case", async () => {
    const verdict = await getVerdict([
      "THEOREM Spec => []Inv",
      "<1>2. Inv /\\ [Next]_vars => Inv'",
      "  BY DEF Inv, Next, vars",
      "<1>. QED  BY <1>2, PTL DEF Spec",
    ]);
    expect(verdict).toBe("sat");
  });

  it("proves a chain of leads-to steps", async () => {
    const verdict = await getVerdict([
      "THEOREM Spec => (x = 0 ~> x = 2)",
      "<1>1. Spec => (x = 0 ~> x = 1)",
      "  OMITTED",
      "<1>2. Spec => (x = 1 ~> x = 2)",
      "  OMITTED",
      "<1>. QED  BY <1>1, <1>2, PTL",
    ]);
    expect(verdict).toBe("unsat");
  });

  it("fails a chain of leads-to steps with a missing link", async () => {
    const verdict = await getVerdict([
      "THEOREM Spec => (x = 0 ~> x = 2)",
      "<1>1. Spec => (x = 0 ~> x = 1)",
      "  OMITTED",
      "<1>. QED  BY <1>1, PTL",
    ]);
    expect(verdict).toBe("sat");
  });

  it("proves progress from weak fairness when the action stays enabled", async () => {
    const verdict = await getVerdict([
      "THEOREM ASSUME []ENABLED <<Next>>_vars PROVE Spec => []<><<Next>>_vars",
      "  BY PTL DEF Spec",
    ]);
    expect(verdict).toBe("unsat");
  });

  it("fails progress from weak fairness when the action is only enabled infinitely often", async () => {
    const verdict = await getVerdict([
      "THEOREM ASSUME []<>ENABLED <<Next>>_vars PROVE Spec => []<><<Next>>_vars",
      "  BY PTL DEF Spec",
    ]);
    expect(verdict).toBe("sat");
  });

  it("proves progress from strong fairness when the action is enabled infinitely often", async () => {
    const verdict = await getVerdict([
      "THEOREM ASSUME []<>ENABLED <<Next>>_vars PROVE SF_vars(Next) => []<><<Next>>_vars",
      "  BY PTL",
    ]);
    expect(verdict).toBe("unsat");
  });

  it("treats formulas that print differently as different atoms", async () => {
    expect(await getVerdict(["THEOREM ASSUME x = 1 PROVE x = 1", "  BY PTL"])).toBe("unsat");
    expect(await getVerdict(["THEOREM ASSUME x = 1 PROVE 1 = x", "  BY PTL"])).toBe("sat");
  });

  it("keeps a constant assumption for every state but a variable one only for the first", async () => {
    expect(
      await getVerdict(["THEOREM ASSUME NEW CONSTANT c, c = 1 PROVE [](c = 1)", "  BY PTL"]),
    ).toBe("unsat");
    expect(await getVerdict(["THEOREM ASSUME x = 1 PROVE [](x = 1)", "  BY PTL"])).toBe("sat");
  });

  it.each([
    ["a theorem about a variable", "x = 1", "ASSUME x = 1 PROVE [](x = 1)", "<1>1, T", "sat"],
    [
      "a theorem that only a hidden assumption proves",
      "x = 1",
      "ASSUME x = 1 PROVE [](x = 1)",
      "T",
      "sat",
    ],
    ["a theorem about constants", "0 = 0", "ASSUME x = 1 PROVE [](0 = 0)", "T", "unsat"],
    ["a theorem about every state", "[](x = 1)", "ASSUME x = 2 PROVE [](x = 1)", "T", "unsat"],
  ])("lets a step cite %s in its own proof", async (_case, theorem, step, facts, expected) => {
    const verdict = await getVerdict([
      `THEOREM T == ${theorem}`,
      `<1>1. ${step}`,
      `  BY ${facts}, PTL`,
      "<1>2. QED",
      "  OMITTED",
    ]);
    expect(verdict).toBe(expected);
  });

  const DECLARED = ["EXTENDS Naturals", "VARIABLE z", "THEOREM T == z \\in Nat", "  OMITTED"];

  it.each([
    {
      from: "its module",
      library: [],
      theorem: ["THEOREM T == x \\in Nat", "  OMITTED"],
      name: "T",
    },
    {
      from: "an extended module",
      library: DECLARED,
      extended: "Library",
      theorem: [],
      name: "T",
      variable: "z",
    },
    {
      from: "an instance",
      library: DECLARED,
      theorem: ["I == INSTANCE Library WITH z <- x"],
      name: "I!T",
    },
    {
      from: "an instance with an assumption",
      library: [DECLARED[0], "CONSTANT d", "ASSUME A == d = 0", ...DECLARED.slice(1)],
      theorem: ["I == INSTANCE Library WITH z <- x, d <- 0"],
      name: "I!A, I!T",
    },
    {
      from: "an unnamed instance",
      library: DECLARED,
      theorem: ["INSTANCE Library WITH z <- x"],
      name: "T",
    },
    {
      from: "an instance of a nested module",
      library: [],
      theorem: ["---- MODULE Inner ----", ...DECLARED, "====", "I == INSTANCE Inner WITH z <- x"],
      name: "I!T",
    },
  ])("takes a proved theorem from $from for every state", async (example) => {
    const variable = example.variable ?? "x";
    const getClaimVerdict = (claim: string) =>
      getVerdict(
        [
          ...example.theorem,
          `THEOREM ASSUME ${variable} = 1 PROVE ${claim}`,
          `  BY ${example.name}, PTL`,
        ],
        example.library,
        example.extended,
      );
    expect(await getClaimVerdict(`[](${variable} \\in Nat)`)).toBe("unsat");
    expect(await getClaimVerdict(`[](${variable} = 1)`)).toBe("sat");
  });

  it.each([
    ["a variable", "x", "sat"],
    ["a constant", "c", "unsat"],
  ])("lets a step cite an instance's assumption about %s", async (_case, name, expected) => {
    const verdict = await getVerdict([
      "CONSTANT c",
      "---- MODULE Inner ----",
      "CONSTANT d",
      "ASSUME A == d = 0",
      "====",
      `I == INSTANCE Inner WITH d <- ${name}`,
      `THEOREM ASSUME x = 0 PROVE [](${name} = 0)`,
      "<1> USE I!A",
      "<1> QED",
      "  BY PTL",
    ]);
    expect(verdict).toBe(expected);
  });

  it("fails to split on constant cases under an assumption about an operator a proof defines", async () => {
    const verdict = await getVerdict([
      "THEOREM TRUE",
      "<1>. DEFINE P(T) == T # {}",
      "<1>1. ASSUME NEW T, P(T) PROVE T = T",
      "  <2>1. CASE T = {}",
      "    OMITTED",
      "  <2>2. CASE ~(T = {})",
      "    OMITTED",
      "  <2>. QED  BY <2>1, <2>2, PTL",
      "<1>. QED  OBVIOUS",
    ]);
    expect(verdict).toBe("sat");
  });

  it("fails to split on constant cases, which hold always", async () => {
    const verdict = await getVerdict([
      "THEOREM ASSUME NEW T PROVE T = T",
      "<1>1. CASE T = {}",
      "  OMITTED",
      "<1>2. CASE ~(T = {})",
      "  OMITTED",
      "<1>. QED  BY <1>1, <1>2, PTL",
    ]);
    expect(verdict).toBe("sat");
  });

  it("fails a step whose ENABLED needs a hidden definition, as tlapm's soundness check does", () => {
    expect(() =>
      getInput([
        "THEOREM ASSUME []ENABLED <<Next>>_vars PROVE Spec => []<><<Next>>_vars",
        "  BY ExpandENABLED, PTL DEF Spec",
      ]),
    ).toThrow(TlaProverError);
  });
});

describe("PTL takes a step as true in every state only if it is, where tlapm b91fb6c proves false theorems", () => {
  it.each([
    [
      "the variable bound of NEW in a theorem",
      [
        "THEOREM ASSUME NEW f \\in {x} PROVE [](f = x)",
        "<1>1. f = x",
        "  OBVIOUS",
        "<1>. QED  BY <1>1, PTL",
      ],
    ],
    [
      "the variable bound of NEW in a step",
      [
        "THEOREM \\A f \\in {x} : [](f = x)",
        "<1>1. ASSUME NEW f \\in {x} PROVE [](f = x)",
        "  <2>1. f = x",
        "    OBVIOUS",
        "  <2>. QED  BY <2>1, PTL",
        "<1>. QED  BY <1>1",
      ],
    ],
    [
      "an assumption about one state",
      [
        "THEOREM (x = 0 => [](vars = <<0>>)) => [](x = 0 => [](vars = <<0>>))",
        "<1>. SUFFICES ASSUME ASSUME x = 0 PROVE [](vars = <<0>>)",
        "              PROVE [](x = 0 => [](vars = <<0>>))",
        "  OBVIOUS",
        "<1>. QED  BY PTL",
      ],
    ],
    [
      "an operator that negates its argument",
      [
        "Not(a) == ~a",
        "THEOREM ASSUME Not([](x = 0)) PROVE [](Not([](x = 0)))",
        "  BY PTL DEF Not",
      ],
    ],
  ])("fails a theorem that depends on %s", async (_reason, theorem) => {
    expect(await getVerdict(theorem)).toBe("sat");
  });

  it("still proves a theorem from a step under a constant bound", async () => {
    const verdict = await getVerdict([
      "THEOREM ASSUME NEW f \\in Nat PROVE [](f = f)",
      "<1>1. f = f",
      "  OBVIOUS",
      "<1>. QED  BY <1>1, PTL",
    ]);
    expect(verdict).toBe("unsat");
  });
});
