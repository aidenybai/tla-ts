import { describe, expect, it } from "vite-plus/test";
import { createContractRunner } from "./contracts-harness";

const runContracts = createContractRunner();

describe("a contract file proves a module by running its code", () => {
  it("proves a module with private state and statements that run when it loads", () => {
    expect(runContracts("meter")).toMatchInlineSnapshot(`
      "proved init
      proved add
      proved reset
      proved Bounded
      assumed: Numbers are integers, and no result passes 2^53
      assumed: Only this module's exported functions change its state
      JS.tla ran add, reset through 40 states with the clock stopped
      exit 0"
    `);
  });

  it("fails a change that only a later call makes", () => {
    expect(
      runContracts("meter", [
        { file: "meter.ts", from: "shown = Math", to: "shown = calls === 50 ? 9 : Math" },
      ]),
    ).toMatchInlineSnapshot(`
      "proved init
      failed add
        meter.tla.ts:11 add can break post.shown === (size > pre.shown ? size : pre.shown) when it returns
      proved reset
      blocked Bounded: it relies on add
      assumed: Numbers are integers, and no result passes 2^53
      assumed: Only this module's exported functions change its state
      JS.tla ran add, reset through 40 states with the clock stopped
      exit 12"
    `);
  });

  it("fails a result that depends on the time", () => {
    expect(
      runContracts("meter", [
        { file: "meter.ts", from: "  shown = 0;", to: "  shown = Date.now() > 5 ? 0 : 1;" },
      ]),
    ).toMatchInlineSnapshot(`
      "proved init
      proved add
      failed reset
        meter.tla.ts:16 reset can break post.shown === 0 when it returns
      blocked Bounded: it relies on reset
      assumed: Numbers are integers, and no result passes 2^53
      assumed: Only this module's exported functions change its state
      JS.tla ran add, reset through 40 states with the clock stopped
      exit 12"
    `);
  });

  it("fails an error of another class", () => {
    expect(
      runContracts("meter", [
        { file: "meter.ts", from: "throw new LimitError", to: "throw new RangeError" },
      ]),
    ).toMatchInlineSnapshot(`
      "proved init
      failed add
        meter.tla.ts:10 add can break exit.error instanceof meter.LimitError when it throws
      proved reset
      blocked Bounded: it relies on add
      assumed: Numbers are integers, and no result passes 2^53
      assumed: Only this module's exported functions change its state
      JS.tla ran add, reset through 40 states with the clock stopped
      exit 12"
    `);
  });

  it("fails a function that changes the state and has no contract", () => {
    expect(
      runContracts("meter", [
        {
          file: "meter.ts",
          from: "export const reset",
          to: "export const drop = () => {\n  shown -= 9;\n};\n\nexport const reset",
        },
      ]),
    ).toMatchInlineSnapshot(`
      "proved init
      failed drop
        meter.ts:17 drop changes the state and has no contract: export const … = TLA.contract(drop, …)
      proved add
      proved reset
      blocked Bounded: it relies on drop
      assumed: Numbers are integers, and no result passes 2^53
      assumed: Only this module's exported functions change its state
      JS.tla ran add, reset through 40 states with the clock stopped
      exit 12"
    `);
  });

  it("assumes one time while the module loads", () => {
    expect(
      runContracts("meter", [
        {
          file: "meter.ts",
          from: 'limits.set("most", 5);',
          to: 'limits.set("most", Date.now() > 0 ? 5 : 6);',
        },
      ]),
    ).toMatchInlineSnapshot(`
      "proved init
      proved add
      proved reset
      proved Bounded
      assumed: Numbers are integers, and no result passes 2^53
      assumed: The module and its packages load at one fixed time
      assumed: Only this module's exported functions change its state
      JS.tla ran add, reset through 40 states with the clock stopped
      exit 0"
    `);
  });

  it("rejects a change that comes after the call returns", () => {
    expect(
      runContracts("meter", [
        {
          file: "meter.ts",
          from: "  shown = 0;",
          to: "  shown = 0;\n  void Promise.resolve().then(() => {\n    shown = 9;\n  });",
        },
      ]),
    ).toMatchInlineSnapshot(`
      "TlaTypeScriptError: meter.ts:4:1 tla-ts can't prove a module that runs statements when it loads
      tla-ts also ran the module's code, and stopped: meter.ts:20:5 tla-ts can't prove a change of shown after reset returns
      exit 255"
    `);
  });
});
