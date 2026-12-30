import { describe, expect, it } from "vite-plus/test";
import { createStepEngineHarness, type Mode } from "./step-engine-harness";

const harness = createStepEngineHarness();

const MODES: Mode[] = ["default", "off", "differential"];

const check = async (source: string, mode: Mode, isWaiting = false) => {
  const result = await harness.checkModel(source, mode, "spec.ts", undefined, {
    isLowerable: true,
    isWaiting,
  });
  return [result.status, result.distinct, result.generated, result.message];
};

const getOrderModel = (body: string, ...orders: string[]) => `const log: string[] = [];
export const run = () => {
  log.length = 0;
  ${body}
};
export const isOrdered = () => log.join() === "" || ${orders.map((order) => `log.join() === "${order}"`).join(" || ")};
`;

const ORDERS = [
  {
    name: "ticks before promise jobs",
    body: 'Promise.resolve().then(() => { log.push("m"); });\n  process.nextTick(() => { log.push("t"); });',
    order: "t,m",
    other: "m,t",
  },
  {
    name: "ticks before promise jobs after a timer",
    body: `setTimeout(() => {
    queueMicrotask(() => { log.push("m"); process.nextTick(() => { log.push("u"); }); });
    process.nextTick(() => { log.push("t"); queueMicrotask(() => { log.push("n"); }); });
  }, 0);`,
    order: "t,m,n,u",
    other: "m,t,u,n",
  },
];

const MODELS = [
  {
    name: "a model whose only job is a tick",
    source: `let isOn = false;
export const toggle = () => { process.nextTick(() => { isOn = !isOn; }); };
export const isBoolean = () => typeof isOn === "boolean";
`,
    states: [2, 3],
  },
  {
    name: "two actions that each leave a tick, which adds another",
    source: `let value = 0;
export const add = () => { process.nextTick(() => { process.nextTick(() => { value = (value + 1) % 3; }); }); };
export const double = () => { Promise.resolve().then(() => { process.nextTick(() => { value = (value * 2) % 3; }); }); };
export const isSmall = () => value < 3;
`,
    states: [3, 7],
  },
  {
    name: "an action that awaits a tick",
    source: `let value = 0;
let isBusy = false;
export const start = async () => {
  if (isBusy) return;
  isBusy = true;
  await new Promise<void>((resolve) => { process.nextTick(resolve); });
  value = (value + 1) % 3;
  isBusy = false;
};
export const isIdle = () => !isBusy;
`,
    states: [3, 4],
  },
];

describe.each(MODES)("runs process.nextTick in a model with the step engine's %s mode", (mode) => {
  it.each(ORDERS)("runs $name", async (entry) => {
    expect(await check(getOrderModel(entry.body, entry.order), mode)).toEqual([
      "success",
      2,
      3,
      undefined,
    ]);
    expect((await check(getOrderModel(entry.body, entry.other), mode))[0]).toBe(
      "invariant-violation",
    );
  });

  it("runs ticks before promise jobs in each of two waiting timers", async () => {
    const getTwice = (order: string) => getOrderModel(ORDERS[1].body, order, `${order},${order}`);
    expect((await check(getTwice(ORDERS[1].order), mode, true))[0]).toBe("success");
    expect((await check(getTwice(ORDERS[1].other), mode, true))[0]).toBe("invariant-violation");
    expect((await check(getOrderModel(ORDERS[1].body, ORDERS[1].order), mode, true))[0]).toBe(
      "invariant-violation",
    );
  });

  it.each(MODELS)("adds no state to $name", async (model) => {
    const twin = model.source.replaceAll("process.nextTick(", "queueMicrotask(");
    const expected = ["success", ...model.states, undefined];
    expect(await check(twin, mode)).toEqual(expected);
    expect(await check(model.source, mode)).toEqual(expected);
  });
});

it("adds no state where only a comment and a string name nextTick", async () => {
  const getSource = (name: string) => `// ${name}
let count = 0;
export const add = () => { Promise.resolve().then(() => { count = (count + 1) % 4; }); };
export const reset = () => { if ("${name}".length === 8) count = 0; };
`;
  const expected = ["success", 4, 9, undefined];
  expect(await check(getSource("nextTock"), "default")).toEqual(expected);
  expect(await check(getSource("nextTick"), "default")).toEqual(expected);
});

it("checks the type of an argument that a tick passes with -checkTypes", async () => {
  const checkArgument = (argument: string) =>
    harness.checkModel(
      `let count = 0;
const add = (amount: number) => { count = (count + Number(amount)) % 3; };
export const run = () => { process.nextTick(add, JSON.parse('${argument}')); };
`,
      "default",
      "spec.ts",
      undefined,
      { isTypeChecked: true },
    );
  const right = await checkArgument("1");
  expect([right.status, right.distinct]).toEqual(["success", 3]);
  expect((await checkArgument('"1"')).message).toContain(
    'add is called with \\"1\\", outside the type number of its parameter amount',
  );
});
