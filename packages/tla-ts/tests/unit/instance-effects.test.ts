import { describe, expect, it } from "vite-plus/test";
import { check, formatValue } from "../../src";

const HELD = [
  "---- MODULE Held ----",
  "EXTENDS Integers",
  "VARIABLE v",
  "One == v",
  "Two == v + v",
  "Both == One + Two",
  "Again == One",
  "Pair == <<v>>",
  "First == v[1] + v[1]",
  "====",
].join("\n");

interface CountOptions {
  init: string;
  next: string;
  isInitial: boolean;
}

const getCount = async (options: CountOptions) => {
  const result = await check({
    source: [
      "---- MODULE M ----",
      "EXTENDS Integers, TLC",
      "VARIABLE x",
      "ASSUME TLCSet(1, 0)",
      "Count(a) == IF TLCSet(1, TLCGet(1) + 1) THEN TLCGet(1) ELSE 0",
      "Counted == Count(0)",
      "Alias == Counted",
      "H == INSTANCE Held WITH v <- Counted",
      "K == INSTANCE Held WITH v <- H!One",
      "A == INSTANCE Held WITH v <- Alias",
      "P(p) == INSTANCE Held WITH v <- p",
      `Init == ${options.init}`,
      `Next == ${options.next}`,
      `Inv == ${options.isInitial ? "x < 0" : "x = 0"}`,
      "====",
    ].join("\n"),
    config: "INIT Init\nNEXT Next\nINVARIANT Inv\nCHECK_DEADLOCK FALSE",
    loadModule: (name) => (name === "Held" ? HELD : undefined),
  });
  const state = result.violation?.trace.at(-1)?.state;
  return state && formatValue(state.x);
};

const INSTANCE = "INSTANCE Held WITH v <-";

const LET = "LET d == Count(0) IN ";

const checkCounts = async (form: string, sum: string, expected: number) => {
  expect([
    await getCount({
      init: "x = 0",
      next: form.replace("STEP", `x = 0 /\\ x' = ${sum}`),
      isInitial: false,
    }),
    await getCount({
      init: form.replace("STEP", `x = ${sum}`),
      next: "UNCHANGED x",
      isInitial: true,
    }),
  ]).toEqual([String(expected), String(expected)]);
};

// TLC's SubstInNode gives each operator of an instance that it enters a new LazyValue, and its Tool#getNextStates evaluates a LET definition at each reference.
describe("an instance whose substitute counts its evaluations", () => {
  it.each([
    ["a LET definition", `${LET}LET L == ${INSTANCE} d IN STEP`, "L!Two", 2],
    [
      "a LET definition that the step also reads",
      `${LET}LET L == ${INSTANCE} d IN STEP`,
      "L!Both + d",
      5,
    ],
    [
      "a definition of the same LET",
      `LET d == Count(0) L == ${INSTANCE} d IN STEP`,
      "L!Two + L!Two",
      6,
    ],
    [
      "a LET definition that names another",
      `${LET}LET e == d IN LET L == ${INSTANCE} e IN STEP`,
      "L!Two + L!Both",
      8,
    ],
    [
      "an operator of another LET instance",
      `${LET}LET L == ${INSTANCE} d IN LET R == ${INSTANCE} L!One IN STEP`,
      "R!Two + R!One",
      4,
    ],
    [
      "a name of an operator of another LET instance",
      `${LET}LET L == ${INSTANCE} d IN LET R == ${INSTANCE} L!Again IN STEP`,
      "R!Two + R!One",
      4,
    ],
    [
      "a tuple in an operator of another LET instance",
      `${LET}LET L == ${INSTANCE} d IN LET R == ${INSTANCE} L!Pair IN STEP`,
      "R!First + R!First",
      6,
    ],
    ["a tuple of definitions", `LET L == ${INSTANCE} <<Counted>> IN STEP`, "L!First", 2],
    ["a definition of the module", `LET L == ${INSTANCE} Counted IN STEP`, "L!Two", 2],
    ["an alias of a definition", `LET L == ${INSTANCE} Alias IN STEP`, "L!Two", 2],
    ["an operator of a module instance", "STEP", "K!Two", 2],
    ["an alias in a module instance", "STEP", "A!Two", 2],
  ])("evaluates %s once for each operator it enters", async (_substitute, form, sum, expected) => {
    await checkCounts(form, sum, expected);
  });

  it.each([
    ["a parameter of the instance", "STEP", "P(Count(0))!Two", 2],
    [
      "a bound variable",
      `\\E d \\in {Count(0)} : LET L == ${INSTANCE} d IN STEP`,
      "L!Two + L!One",
      3,
    ],
  ])("evaluates %s once", async (_substitute, form, sum, expected) => {
    await checkCounts(form, sum, expected);
  });

  it("evaluates a definition beside a variable in a tuple once for each operator it enters", async () => {
    const step = `LET L == ${INSTANCE} <<Counted, x>> IN x = 0 /\\ x' = L!First + L!First`;
    expect([await getCount({ init: "x = 0", next: step, isInitial: false })]).toEqual(["6"]);
  });

  it.each([
    ["a definition", "B"],
    ["a tuple", "<<B>>"],
  ])("reports an unknown operator where %s leads back to itself", async (_form, body) => {
    await expect(
      check({
        source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\nA == ${body}\nB == A\nH == INSTANCE Held WITH v <- A\nInit == x = 0\nNext == x' = H!Two\n====`,
        config: "INIT Init\nNEXT Next",
        loadModule: (name) => (name === "Held" ? HELD : undefined),
      }),
    ).rejects.toThrow("Unknown operator: `B'");
  });
});
