import { afterEach, describe, expect, it } from "vite-plus/test";
import { check, parseModule } from "../../src";
import { setFirstReadPassed } from "../../src/codegen";

// A module prepared as JS.tla's runtime is, whose generated code passes the values of what an
// operator reads first. A LET keeps each operator from being inlined. Each test operator runs once
// interpreted, then generated, and the third call fails, where TLC, which evaluates an argument or
// a LET definition where the body first reads it, reports the failure that the body reads first.
const RUNTIME = `---- MODULE Runtime ----
EXTENDS Naturals, TLC
Fail(i, name) == Assert(i < 3, name)
Pick(a, b) == LET r == IF a THEN 1 ELSE b IN r
Late(a, b) == LET c == Fail(a, "c") IN <<c, b>>
Picked(i) == Pick(TRUE, Fail(i, "b"))
Lated(i) == Late(i, Fail(i, "b"))
Bound(i) == LET x == Fail(i, "x") y == Fail(i, "y") IN <<y, x>>
====`;

const checkRuntime = (name: string) =>
  check({
    source: `---- MODULE Spec ----
EXTENDS Runtime
VARIABLE v
Init == v = 0 /\\ \\A i \\in 1..3 : ${name}(i) \\notin {}
Next == UNCHANGED v
====`,
    config: "INIT Init\nNEXT Next",
    preparedModules: [
      {
        name: "Runtime",
        text: RUNTIME,
        tokens: [],
        module: parseModule(RUNTIME),
        levels: undefined,
      },
    ],
  });

const getOutcome = async (name: string) => {
  const result = await checkRuntime(name);
  return [result.status, result.failure?.message];
};

afterEach(() => setFirstReadPassed(true));

describe("first reads", () => {
  it("leaves lazy an argument that the operator reads only on some branch", async () => {
    expect(await getOutcome("Picked")).toEqual(["success", undefined]);
  });

  it("leaves lazy an argument that the operator reads after it could fail", async () => {
    const outcome = await getOutcome("Lated");
    expect(outcome[1]).toContain('"c"');
    setFirstReadPassed(false);
    expect(await getOutcome("Lated")).toEqual(outcome);
  });

  it("evaluates the LET definition that its body reads first before the others", async () => {
    const outcome = await getOutcome("Bound");
    expect(outcome[1]).toContain('"y"');
    setFirstReadPassed(false);
    expect(await getOutcome("Bound")).toEqual(outcome);
  });
});
