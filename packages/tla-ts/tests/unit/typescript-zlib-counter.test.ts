import { describe, expect, it } from "vite-plus/test";
import {
  type CheckSettings,
  createStepEngineHarness,
  type EngineResult,
  getCounts,
} from "./step-engine-harness";

const harness = createStepEngineHarness(undefined, undefined, undefined, 20);
const checkModel = (source: string, settings?: CheckSettings, change?: [string, string]) =>
  harness.checkModel(source, "default", undefined, change, {
    config: "CHECK_DEADLOCK FALSE",
    maxStoredValues: 3_000_000,
    ...settings,
  });

const getShown = (result: EngineResult) => [
  ...getCounts(result),
  result.queued,
  result.counter,
  result.trace,
  result.locations,
  result.notes,
  result.prints,
];

const COUNTER = `import { deflateRaw } from "node:zlib";
let isEmpty = false;
export const pack = () => {
  deflateRaw("a", (_error, packed) => { isEmpty = packed.length === 0; });
};
class Store {
  count = 0;
}
const store = new Store();
export const add = () => {
  store.count++;
};
`;
const HOLDS = "export const holds = () => !isEmpty;\n";
const LATE_FAULT = `${COUNTER}let mode = 0;
export const turn = () => {
  if (mode === 6) throw new Error("six");
  mode++;
};
export const read = () => mode;
export const readAgain = () => mode;
export const holds = () => mode < 6;
`;

describe("stops at a counter that nothing reads, in a model that calls node:zlib", () => {
  it("after few states", async () => {
    const result = await checkModel(COUNTER + HOLDS);
    expect(result).toMatchObject({
      status: "success",
      counter: { name: "store.count", isCountingUp: true },
      notes: ["pack: work"],
    });
    expect(result.generated).toBeLessThan(25);
  });

  it.each([
    [
      "whose counter ends right after the proof starts",
      COUNTER.replace("store.count++", "if (store.count < 14) store.count++") + HOLDS,
      "success",
    ],
    [
      "with a violation right after the proof starts",
      `${COUNTER}export const holds = () => store.count < 14;\n`,
      "invariant-violation",
    ],
    ["with a fault that the proof finds first", LATE_FAULT, "invariant-violation"],
  ])("but searches every state of a model %s", async (_title, source, status) => {
    const result = await checkModel(source, { isStrict: false });
    const whole = await checkModel(source, { isStrict: false, coverage: 1 });
    expect(getShown(result)).toEqual(getShown(whole));
    expect(result.status).toBe(status);
    expect(result.generated).toBeGreaterThan(20);
  });

  it("but not where a step prints", async () => {
    const print: [string, string] = ["\\/ add\n", '\\/ (add /\\ PrintT("added"))\n'];
    const settings: CheckSettings = { maxStoredValues: 400_000 };
    const result = await checkModel(COUNTER + HOLDS, settings, print);
    const whole = await checkModel(COUNTER + HOLDS, { ...settings, isContinued: true }, print);
    expect(getShown(result)).toEqual(getShown(whole));
    expect(result.prints.length).toBeGreaterThan(20);
  });
});
