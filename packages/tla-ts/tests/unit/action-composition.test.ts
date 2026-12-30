import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { check, type CheckResult } from "../../src";
import { FIXTURES, getModuleLoader } from "./check-harness";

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
});
