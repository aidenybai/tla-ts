import { describe, expect, it } from "vite-plus/test";
import { createContractRunner } from "./contracts-harness";

const runContracts = createContractRunner();

const runCounterWith = (code: string) =>
  runContracts("counter", [
    { file: "counter.ts", from: "export let count = 0;", to: `export let count = 0;\n${code}` },
  ]);

const FOLLOWED = `failed evil
  counter.ts:2 evil changes the state and has no contract: export const … = TLA.contract(evil, …)`;

const UNFOLLOWED =
  "tla-ts follows the functions that a module declares by name, and this code can change the state too: move the change into a function of its own";

describe("code that changes the state and has no contract", () => {
  it.each([
    ["an array pattern", "export const evil = () => { [count] = [-1]; };"],
    ["an object pattern", "export const evil = () => { ({ value: count = 1 } = { value: -1 }); };"],
    ["a for loop's target", "export const evil = () => { for (count of [-1]); };"],
    ["a parameter's default", "export const evil = (value = (count = -1)) => value;"],
    ["a cast", "export const evil = () => { (count as number) = -1; };"],
  ])("is found when it writes through %s", (_name, code) => {
    const output = runCounterWith(code);
    expect(output).toContain(FOLLOWED);
    expect(output).toContain("blocked NonNegative: it relies on evil");
  });

  it.each([
    ["an object's method", "export const api = { evil: () => { count = -1; } };"],
    ["a getter", "export const api = { get evil() { count = -1; return 1; } };"],
    ["an array's function", "export const hooks = [() => { count = -1; }];"],
    ["a class's method", "export class Api { evil() { count = -1; } }"],
    ["a constructor", "export class Api { constructor() { count = -1; } }"],
    ["another name", "const evil = () => { count = -1; };\nexport const api = { evil };"],
    [
      "a function that a call returns",
      "[1].forEach(() => undefined);\nexport const make = () => (count > 5 ? undefined : () => { count = -1; });",
    ],
    [
      "a method that a call returns by another name",
      "const api = { evil: () => { count = -1; } };\nexport const get = () => api;",
    ],
    [
      "a function's own function",
      "export const read = () => count;\nread.evil = () => { count = -1; };",
    ],
    [
      "an instance's method",
      "class Meter { held = 0; evil() { this.held += 1; } }\nexport const meter = new Meter();\n[1].forEach(() => undefined);",
    ],
  ])("is an error in %s", (_name, code) => {
    expect(runCounterWith(code)).toContain(UNFOLLOWED);
  });
});

describe("code that changes an object through another name and has no contract", () => {
  const runLimitsWith = (code: string, init: string) =>
    runContracts("counter", [
      {
        file: "counter.ts",
        from: "export let count = 0;",
        to: `export let count = 0;\nexport const limits = { low: 0 };\n${code}`,
      },
      {
        file: "counter.tla.ts",
        from: "export const NonNegative = () => counter.count >= 0;",
        to: "export const Low = () => counter.limits.low === 0;",
      },
      {
        file: "counter.tla.ts",
        from: "state.count === 0",
        to: `state.count === 0${init}`,
      },
    ]);

  const LOW_INIT = " && state.limits.low === 0";

  it.each([
    ["a local", "export const evil = () => { const shared = limits; shared.low = 1; };"],
    [
      "a helper",
      "const set = (value: typeof limits) => { value.low = 1; };\nexport const evil = () => { set(limits); };",
    ],
    ["Object.assign", "export const evil = () => { Object.assign(limits, { low: 1 }); };"],
    ["a result", "const get = () => limits;\nexport const evil = () => { get().low = 1; };"],
  ])("is found when it uses %s", (_name, code) => {
    const output = runLimitsWith(code, LOW_INIT);
    expect(output).toContain("evil changes the state and has no contract");
    expect(output).not.toContain("proved Low");
  });

  it("is found when another module value holds the object", () => {
    const output = runLimitsWith(
      "export const all = [limits];\nexport const evil = () => { all[0].low = 1; };",
      LOW_INIT,
    );
    expect(output).toContain("evil changes the state and has no contract");
    expect(output).not.toContain("proved Low");
  });

  it("leaves code that only reads the object alone", () => {
    const output = runLimitsWith(
      `export const double = () => limits.low * 2;
export const copy = () => ({ ...limits });
export const names = () => Object.keys(limits);
export class LimitError extends Error { constructor() { super("limit"); this.name = "LimitError"; } }`,
      "",
    );
    expect(output).toContain("proved Low");
  });
});
