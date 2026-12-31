import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { check, type CheckResult } from "../../src";
import { FIXTURES, formatCallStackLines, formatCoverage, getModuleLoader } from "./check-harness";

const DIRECTORY = join(FIXTURES, "action-composition");

const getSystemProperties = (value: string) => new Map([["tlc2.tool.impl.Tool.cdot", value]]);

const checkExample = (name: string) =>
  check({
    source: readFileSync(join(DIRECTORY, `${name}.tla`), "utf8"),
    config: readFileSync(join(DIRECTORY, `${name}.cfg`), "utf8"),
    loadModule: getModuleLoader("action-composition"),
    systemProperties: getSystemProperties("true"),
  });

const checkSteps = (definitions: string, config: string, value = "true") =>
  check({
    source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\nInit == x = 0\n${definitions}\n====`,
    config: `INIT Init\nNEXT Next\n${config}`,
    systemProperties: getSystemProperties(value),
  });

const getSummary = (result: CheckResult) => [
  result.status,
  result.generatedStates,
  result.distinctStates,
  result.depth,
  result.violation?.trace.map((step) => step.state.x),
];

describe("action composition with TLC's tlc2.tool.impl.Tool.cdot property", () => {
  it("checks MCCRDT from tlaplus/Examples like TLC", async () => {
    expect(getSummary(await checkExample("MCCRDT"))).toEqual(["success", 2401, 100, 9, undefined]);
  });

  it("checks MCReplicatedLog from tlaplus/Examples like TLC", async () => {
    expect(getSummary(await checkExample("MCReplicatedLog"))).toEqual([
      "success",
      17425,
      1363,
      13,
      undefined,
    ]);
  });

  it("evaluates A \\cdot B in an action property like TLC", async () => {
    const result = await checkSteps(
      "Next == x < 6 /\\ (x' = x + 2 \\/ x' = x + 3)\nProp == [][(x' = x + 1) \\cdot (x' = x + 1)]_x",
      "PROPERTY Prop\nCHECK_DEADLOCK FALSE",
    );
    expect(getSummary(result)).toEqual(["liveness-violation", 3, 3, 2, [0, 3]]);
  });

  it("evaluates A \\cdot B after a step assigns every variable like TLC", async () => {
    const result = await checkSteps(
      "Next == x < 6 /\\ x' \\in {x + 2, x + 3} /\\ ((x' = x + 1) \\cdot (x' = x + 1))",
      "CHECK_DEADLOCK FALSE",
    );
    expect(getSummary(result)).toEqual(["success", 4, 4, 4, undefined]);
  });

  it("computes ENABLED of A \\cdot B like TLC", async () => {
    const result = await checkSteps(
      "Next == x < 3 /\\ x' = x + 1\nInv == ENABLED ((x' = x + 1) \\cdot (x < 2 /\\ x' = x + 1))",
      "INVARIANT Inv",
    );
    expect(getSummary(result)).toEqual(["invariant-violation", 2, 2, 2, [0, 1]]);
  });

  it("reads the property as Java's Boolean.getBoolean does", async () => {
    const definitions = "Next == x < 2 /\\ ((x' = x + 1) \\cdot (x' = x + 1))";
    const [upper, other] = await Promise.all(
      ["TRUE", "yes"].map((value) => checkSteps(definitions, "CHECK_DEADLOCK FALSE", value)),
    );
    expect(getSummary(upper)).toEqual(["success", 3, 2, 2, undefined]);
    expect(other.failure?.message).toMatch(
      /\n: The current version of TLC does not support action composition\.  An incomplete implementation can be enabled via the tlc2\.tool\.impl\.Tool\.cdot=true java property\.$/,
    );
  });

  it("checks the conjuncts after A \\cdot B in the whole step, where TLC checks them in each part", async () => {
    const result = await checkSteps(
      "Next == x < 4 /\\ ((x' = x + 1) \\cdot (x' = x + 1)) /\\ x' = x + 2",
      "CHECK_DEADLOCK FALSE",
    );
    expect(getSummary(result)).toEqual(["success", 5, 3, 3, undefined]);
  });

  it("reports a deadlock where only A takes a step, which TLC misses", async () => {
    const result = await checkSteps("Next == (x' = x + 1) \\cdot (x < 0 /\\ x' = x)", "");
    expect(getSummary(result)).toEqual(["deadlock", 2, 1, 1, [0]]);
  });

  it("reports a B that isn't a boolean in an action property, where TLC throws a ClassCastException", async () => {
    const result = await checkSteps(
      "Next == x < 2 /\\ x' = x + 1\nProp == [][(x' = x + 1) \\cdot 3]_x",
      "PROPERTY Prop\nCHECK_DEADLOCK FALSE",
    );
    expect([result.failure?.message, result.failure?.exitCode]).toEqual([
      "Evaluating action property Prop failed.\nTLC expected a boolean value, but did not find one. 3",
      75,
    ]);
  });

  it.each<[string, string, number | undefined, number[]]>([
    ["Add \\cdot Add \\cdot Add", "compiled search", undefined, [5, 3]],
    ["Add \\cdot (Add \\cdot Add)", "compiled search", undefined, [5, 3]],
    ["Add \\cdot (Add \\cdot Add)", "interpreter", 1000000, [5, 3]],
    ["Some \\cdot (Some \\cdot Add \\/ Add)", "compiled search", undefined, [41, 10]],
    ["Some \\cdot (Some \\cdot Add \\/ Add)", "interpreter", 1000000, [41, 10]],
  ])(
    "counts the intermediate states of only the outermost \\cdot in %s on the %s, as TLC does",
    async (next, _search, maxSetSize, states) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\nInit == x = 0\nAdd == x' = x + 1\nSome == \\E d \\in {1, 2} : x' = x + d\nNext == x < 6 /\\ ${next}\n====`,
        config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
        systemProperties: getSystemProperties("true"),
        maxSetSize,
      });
      expect([result.status, result.generatedStates, result.distinctStates]).toEqual([
        "success",
        ...states,
      ]);
    },
  );

  it.each([
    [
      "a guard before A \\cdot B",
      "Next == x < 3 /\\ ((x' = x + 1 /\\ y' = 0) \\cdot (x' = x + 1 /\\ y' = x))",
      "",
      [5, 3],
      [
        ["line 4, col 9 to line 4, col 22 of module M: 1"],
        [
          "line 5, col 9 to line 5, col 13 of module M: 3",
          "line 5, col 19 to line 5, col 69 of module M: 2",
        ],
      ],
    ],
    [
      "A \\cdot B of named actions",
      "A == x' = x + 1 /\\ y' = y\nB == y' = (y + x) % 3 /\\ x' = x\nNext == x < 3 /\\ A \\cdot B",
      "",
      [7, 4],
      [
        ["line 4, col 9 to line 4, col 22 of module M: 1"],
        [
          "line 7, col 9 to line 7, col 13 of module M: 4",
          "line 7, col 18 to line 7, col 26 of module M: 3",
        ],
      ],
    ],
    [
      "A \\cdot B whose first part takes several steps",
      "A == \\E d \\in {1,2} : x' = x + d /\\ y' = d\nNext == x < 3 /\\ A \\cdot (x' = x /\\ y' = y + 1)",
      "",
      [17, 7],
      [
        ["line 4, col 9 to line 4, col 22 of module M: 1"],
        [
          "line 6, col 9 to line 6, col 13 of module M: 7",
          "line 5, col 23 to line 5, col 42 of module M: 8",
          "line 5, col 15 to line 5, col 19 of module M: 4:12",
          "line 6, col 27 to line 6, col 46 of module M: 8",
        ],
      ],
    ],
    [
      "A \\cdot B after every variable has its value",
      "Next == x < 6 /\\ y' = y /\\ x' \\in {x + 2, x + 3} /\\ ((x' = x + 1) \\cdot (x' = x + 1))",
      "",
      [4, 4],
      [
        ["line 4, col 9 to line 4, col 22 of module M: 1"],
        [
          "line 5, col 9 to line 5, col 13 of module M: 3",
          "|line 5, col 9 to line 5, col 9 of module M: 4",
          "line 5, col 18 to line 5, col 23 of module M: 3",
          "line 5, col 28 to line 5, col 48 of module M: 3",
          "|line 5, col 35 to line 5, col 48 of module M: 3:9",
          "||line 5, col 36 to line 5, col 40 of module M: 3",
          "||line 5, col 43 to line 5, col 47 of module M: 3",
          "line 5, col 54 to line 5, col 84 of module M: 6",
        ],
      ],
    ],
    [
      "A \\cdot B in an action property",
      "Next == x < 3 /\\ x' = x + 1 /\\ y' = y\nP == [][(x' = x + 1 /\\ y' = y) \\cdot (x' = x /\\ y' = y)]_x",
      "PROPERTY P",
      [4, 4],
      [
        ["line 4, col 9 to line 4, col 22 of module M: 1"],
        [
          "line 5, col 9 to line 5, col 13 of module M: 3",
          "|line 5, col 9 to line 5, col 9 of module M: 4",
          "line 5, col 18 to line 5, col 27 of module M: 3",
          "line 5, col 32 to line 5, col 37 of module M: 3",
        ],
        ["line 6, col 8 to line 6, col 58 of module M: 3"],
      ],
    ],
  ])(
    "counts the coverage of %s as TLC does",
    async (_title, definitions, config, states, lines) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLES x, y\nInit == x = 0 /\\ y = 0\n${definitions}\n====`,
        config: `INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE\n${config}`,
        systemProperties: getSystemProperties("true"),
        coverage: 1,
      });
      expect([result.status, result.generatedStates, result.distinctStates]).toEqual([
        "success",
        ...states,
      ]);
      expect(formatCoverage(result)).toEqual(lines);
    },
  );

  it.each([
    [
      "an action",
      "Next == A \\cdot B \\/ A",
      "CHECK_DEADLOCK FALSE",
      [
        ["line 4, col 9 to line 4, col 13 of module M: 1"],
        ["line 5, col 15 to line 5, col 24 of module M: 0"],
        ["line 5, col 15 to line 5, col 24 of module M: 0"],
      ],
    ],
    [
      "ENABLED",
      "Next == A\nInv == ENABLED (A \\cdot B)",
      "INVARIANT Inv\nCHECK_DEADLOCK FALSE",
      [
        ["line 4, col 9 to line 4, col 13 of module M: 2"],
        ["line 5, col 15 to line 5, col 24 of module M: 0"],
        [
          "line 8, col 8 to line 8, col 26 of module M: 2",
          "|line 5, col 15 to line 5, col 24 of module M: 0",
        ],
      ],
    ],
  ])(
    "counts no evaluation of a disabled A \\cdot B in %s, as TLC fails before it counts one",
    async (_title, definitions, config, lines) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\nInit == x = 1\nA == x < 4 /\\ x' = x + 1\nB == x' = x - 1\n${definitions}\n====`,
        config: `INIT Init\nNEXT Next\n${config}`,
        coverage: 1,
      });
      expect(formatCoverage(result)).toEqual(lines);
    },
  );

  it.each([
    [
      "the first part of A \\cdot B",
      "Next == (x' = x + 1 /\\ y' = 1 \\div x) \\cdot (x' = x /\\ y' = y)",
      [
        "Line 5, column 9 to line 5, column 62 in M",
        "Line 5, column 10 to line 5, column 36 in M",
        "Line 5, column 10 to line 5, column 19 in M",
        "Line 5, column 24 to line 5, column 36 in M",
        "Line 5, column 29 to line 5, column 36 in M",
      ],
    ],
    [
      "the second part of A \\cdot B",
      "Next == (x' = x + 1 /\\ y' = y) \\cdot (x' = x /\\ y' = 1 \\div (x - 2))",
      [
        "Line 5, column 9 to line 5, column 68 in M",
        "Line 5, column 39 to line 5, column 67 in M",
        "Line 5, column 39 to line 5, column 44 in M",
        "Line 5, column 49 to line 5, column 67 in M",
        "Line 5, column 54 to line 5, column 67 in M",
      ],
    ],
  ])("prints the call stack of an error in %s as TLC does", async (_title, definitions, lines) => {
    const result = await check({
      source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLES x, y\nInit == x = 0 /\\ y = 0\n${definitions}\n====`,
      config: "INIT Init\nNEXT Next",
      systemProperties: getSystemProperties("true"),
    });
    expect(formatCallStackLines(result)).toEqual(lines);
  });
});
