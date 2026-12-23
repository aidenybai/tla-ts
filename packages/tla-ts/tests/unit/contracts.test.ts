import { describe, expect, it } from "vite-plus/test";
import { createContractRunner } from "./contracts-harness";

const runContracts = createContractRunner();

const RESET = "() => next(counter.count) === 0";

describe("a contract file proves the TypeScript module next to it", () => {
  it("proves an initial state, actions and an invariant", () => {
    expect(runContracts("counter")).toMatchInlineSnapshot(`
      "proved init
      proved increment
      proved reset
      proved NonNegative
      assumed: Numbers are integers, and no result passes 2^53
      assumed: Only this module's exported functions change its state
      JS.tla ran increment, reset through 38 states
      exit 0"
    `);
  });

  it("proves transfer from the contracts of withdraw and deposit", () => {
    expect(runContracts("ledger")).toMatchInlineSnapshot(`
      "proved init
      proved deposit
      proved withdraw
      proved transfer
      proved Solvent
      proved Backed
      assumed: Numbers are integers, and no result passes 2^53
      assumed: Only this module's exported functions change its state
      JS.tla ran deposit, withdraw, transfer through 1156 states
      exit 0"
    `);
  });

  it("proves a callback that returns or throws", () => {
    expect(runContracts("lock")).toMatchInlineSnapshot(`
      "proved init
      proved withLock
      assumed: Numbers are integers, and no result passes 2^53
      assumed: Only this module's exported functions change its state
      JS.tla ran withLock through 197 states
      exit 0"
    `);
  });

  it("proves a loop from its invariant", () => {
    expect(runContracts("largest")).toMatchInlineSnapshot(`
      "proved largest
      assumed: Numbers are integers, and no result passes 2^53
      assumed: Every caller of largest establishes values.length > 0
      JS.tla ran largest through 401 states
      exit 0"
    `);
  });

  it("proves leadsTo and eventually from weak fairness", () => {
    expect(runContracts("job")).toMatchInlineSnapshot(`
      "proved init
      proved start
      proved finish
      proved RunsOnce
      proved Starts
      proved Finishes
      proved Completes
      assumed: Numbers are integers, and no result passes 2^53
      assumed: Only this module's exported functions change its state
      assumed: Something keeps calling start while it can change the state
      assumed: Something keeps calling finish while it can change the state
      JS.tla ran start, finish through 6 states
      exit 0"
    `);
  });

  it("proves always, and liveness from strong fairness", () => {
    expect(
      runContracts("job", [
        { file: "job.tla.ts", from: "unchanged, wf }", to: "always, sf, unchanged, wf }" },
        { file: "job.tla.ts", from: "wf(Finish)", to: "sf(Finish)" },
        {
          file: "job.tla.ts",
          from: "export const Completes",
          to: "export const NeverTwice = () => always(job.runs <= 1);\nexport const Completes",
        },
        {
          file: "job.tla.ts",
          from: "Finishes, Completes]",
          to: "Finishes, NeverTwice, Completes]",
        },
      ]),
    ).toMatchInlineSnapshot(`
      "proved init
      proved start
      proved finish
      proved RunsOnce
      proved Starts
      proved Finishes
      proved NeverTwice
      proved Completes
      assumed: Numbers are integers, and no result passes 2^53
      assumed: Only this module's exported functions change its state
      assumed: Something keeps calling start while it can change the state
      assumed: Something keeps calling finish if it can change the state again and again
      JS.tla ran start, finish through 6 states
      exit 0"
    `);
  });

  it("proves iff and choose", () => {
    expect(
      runContracts("counter", [
        { file: "counter.tla.ts", from: "import { ", to: "import { choose, iff, Nat, " },
        {
          file: "counter.tla.ts",
          from: RESET,
          to: "() => next(counter.count) === choose(Nat, (value) => iff(value <= 0, true))",
        },
      ]),
    ).toMatchInlineSnapshot(`
      "proved init
      proved increment
      proved reset
      proved NonNegative
      assumed: Numbers are integers, and no result passes 2^53
      assumed: Only this module's exported functions change its state
      JS.tla ran increment through 36 states
      JS.tla skipped reset, whose contracts it can't evaluate
      exit 0"
    `);
  });
});

describe("a formula is translated and never run", () => {
  it("rejects Date.now() === 0", () => {
    expect(
      runContracts("counter", [
        { file: "counter.tla.ts", from: RESET, to: "() => Date.now() === 0" },
      ]),
    ).toMatchInlineSnapshot(`
      "TlaTypeScriptError: counter.tla.ts:7:28 A formula calls Date.now, which isn't a formula or a contract operator: tla-ts translates a formula to TLA+ and never runs it
      exit 255"
    `);
  });

  it("rejects [1].push(2) === 2", () => {
    expect(
      runContracts("counter", [
        { file: "counter.tla.ts", from: RESET, to: "() => [1].push(2) === 2" },
      ]),
    ).toMatchInlineSnapshot(`
      "TlaTypeScriptError: counter.tla.ts:7:28 A formula calls [1].push, which isn't a formula or a contract operator: tla-ts translates a formula to TLA+ and never runs it
      exit 255"
    `);
  });

  it("rejects new Date(0).valueOf() === 0", () => {
    expect(
      runContracts("counter", [
        { file: "counter.tla.ts", from: RESET, to: "() => new Date(0).valueOf() === 0" },
      ]),
    ).toMatchInlineSnapshot(`
      "TlaTypeScriptError: counter.tla.ts:7:28 A formula calls new Date(0).valueOf, which isn't a formula or a contract operator: tla-ts translates a formula to TLA+ and never runs it
      exit 255"
    `);
  });

  it("rejects counter.reset() === undefined", () => {
    expect(
      runContracts("counter", [
        { file: "counter.tla.ts", from: RESET, to: "() => counter.reset() === undefined" },
      ]),
    ).toMatchInlineSnapshot(`
      "TlaTypeScriptError: counter.tla.ts:7:28 A formula calls counter.reset, which isn't a formula or a contract operator: tla-ts translates a formula to TLA+ and never runs it
      exit 255"
    `);
  });

  it("rejects counter.count / 2 === 0", () => {
    expect(
      runContracts("counter", [
        { file: "counter.tla.ts", from: RESET, to: "() => counter.count / 2 === 0" },
      ]),
    ).toMatchInlineSnapshot(`
      "TlaTypeScriptError: counter.tla.ts:7:28 tla-ts proves over integers, which / and % leave or round differently in TLA+
      exit 255"
    `);
  });

  it("rejects { return next(counter.count) === 0; }", () => {
    expect(
      runContracts("counter", [
        { file: "counter.tla.ts", from: RESET, to: "() => { return next(counter.count) === 0; }" },
      ]),
    ).toMatchInlineSnapshot(`
      "TlaTypeScriptError: counter.tla.ts:7:28 Write a formula as one expression: tla-ts translates it to TLA+ and never runs it
      exit 255"
    `);
  });

  it("rejects { try { return true; } catch { return false; } }", () => {
    expect(
      runContracts("counter", [
        {
          file: "counter.tla.ts",
          from: RESET,
          to: "() => { try { return true; } catch { return false; } }",
        },
      ]),
    ).toMatchInlineSnapshot(`
      "TlaTypeScriptError: counter.tla.ts:7:28 Write a formula as one expression: tla-ts translates it to TLA+ and never runs it
      exit 255"
    `);
  });
});

describe("a contract file rejects code that tla-ts can't model", () => {
  it("rejects state that the module keeps to itself", () => {
    expect(
      runContracts("lock", [
        { file: "lock.ts", from: "let isHeld", to: "let isHeld = false;\nlet attempts" },
        {
          file: "lock.ts",
          from: "= false;\n\nexport const withLock",
          to: "= 0;\n\nexport const withLock",
        },
        { file: "lock.ts", from: "isHeld = true;", to: "isHeld = true;\n  attempts += 1;" },
      ]),
    ).toMatchInlineSnapshot(`
      "TlaTypeScriptError: lock.ts:4:5 Export attempts: it is state, and a contract can only describe the state that the module exports
      exit 255"
    `);
  });

  it("rejects two names for an object that changes in place", () => {
    expect(
      runContracts("ledger", [
        {
          file: "ledger.ts",
          from: "  balances[id] -= amount;",
          to: "  const shared = balances;\n  shared[id] -= amount;",
        },
      ]),
    ).toMatchInlineSnapshot(`
      "TlaTypeScriptError: ledger.ts:14:18 balances shares an object, which this module also changes in place, so tla-ts can't tell which names see a change: copy the object, or build a new one for each change
      exit 255"
    `);
  });

  it("rejects a thrown string, which could pass for the class it names", () => {
    expect(
      runContracts("ledger", [
        {
          file: "ledger.ts",
          from: 'new RangeError("A deposit must be positive")',
          to: '"RangeError"',
        },
      ]),
    ).toMatchInlineSnapshot(`
      "TlaTypeScriptError: ledger.ts:8:26 Throw an error: tla-ts names each error by its class
      exit 255"
    `);
  });

  it("rejects a function that the module assigns again", () => {
    expect(
      runContracts("counter", [
        { file: "counter.ts", from: "const reset", to: "let reset" },
        { file: "counter.ts", from: "count += n", to: "reset = () => {}" },
      ]),
    ).toMatchInlineSnapshot(`
      "TlaTypeScriptError: counter.ts:7:20 tla-ts can't prove a call of reset, which the module assigns again
      exit 255"
    `);
  });

  it("rejects a loop without an invariant", () => {
    expect(
      runContracts("largest", [
        { file: "largest.tla.ts", from: ", loops: { largest: [Scan] }", to: "" },
      ]),
    ).toMatchInlineSnapshot(`
      "TlaTypeScriptError: largest.ts:3:3 largest has 1 loops, and prove() gives it 0 loop invariants
      exit 255"
    `);
  });
});
