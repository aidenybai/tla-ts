import { describe, expect, it } from "vite-plus/test";
import { createStepEngineHarness, getCounts } from "./step-engine-harness";
import type { EngineResult, Mode } from "./step-engine-harness";

const harness = createStepEngineHarness();
const checkModel = (source: string, mode: Mode) =>
  harness.checkModel(source, mode, undefined, undefined, { config: "CHECK_DEADLOCK FALSE" });

const getClockCrossings = (result: EngineResult) =>
  result.crossings
    .map((entry) => entry[0])
    .filter((name) => /^(?:Binary|Relational|Equality)RightThen@/.test(name));

const checkBothEngines = async (source: string) => {
  const native = await checkModel(source, "differential");
  const plain = await checkModel(source, "off");
  expect(getCounts(native)).toEqual(getCounts(plain));
  expect(native.message).toBe(plain.message);
  expect(native.trace).toEqual(plain.trace);
  return native;
};

const getComparison = (read: string, comparison: string) => `let runs = 0;
let last = 0;
export const run = () => {
  const now = ${read};
  if (${comparison}) runs = (runs + 1) % 3;
  last = now;
  return runs;
};
`;

describe("compares times the host's clock gives natively", () => {
  it.each([
    ["Date.now()", "now < last"],
    ["Date.now()", "now > last"],
    ["Date.now()", "now <= last"],
    ["Date.now()", "now >= last"],
    ["Date.now()", "now < 1000 || 5 >= last"],
    ["Date.now()", "now < 0.5"],
    ["performance.now()", "now < last"],
    ["performance.now()", "now > last"],
    ["performance.now()", "now <= last"],
    ["performance.now()", "now > last || now >= 0.5"],
  ])("takes the ways JS.tla takes at %s with %s", async (read, comparison) => {
    const native = await checkBothEngines(getComparison(read, comparison));
    expect(native.status).toBe("success");
    expect(getClockCrossings(native)).toEqual([]);
  });

  it("leaves a sum that Node rounds to JS.tla", async () => {
    const native = await checkBothEngines(
      getComparison("performance.now()", "now + 5000 > last + 5000"),
    );
    expect(getClockCrossings(native)).toContain("RelationalRightThen@ESRuntime");
  });

  it("stops where JS.tla stops after the sixteenth fork", async () => {
    const native = await checkBothEngines(`let below = 0;
export const run = () => {
  for (let index = 0; index < 17; index++) if (Date.now() < 0) below = 1;
};
`);
    expect(native.message).toContain("fork more than 16 times");
  });
});
