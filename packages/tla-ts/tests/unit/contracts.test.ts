import { describe, expect, it } from "vite-plus/test";
import { createContractRunner } from "./contracts-harness";

const runContracts = createContractRunner();

const RESET = "(_args, _pre: State, post: State) => post.count === 0";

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

  it("infers what a loop keeps true from the contract and the loop's condition", () => {
    expect(runContracts("largest")).toMatchInlineSnapshot(`
      "proved largest
      assumed: Numbers are integers, and no result passes 2^53
      assumed: Every caller of largest establishes values.length > 0
      JS.tla ran largest through 401 states
      exit 0"
    `);
  });

  it("proves a loop with TLA.loopInvariant for the fact it can't infer", () => {
    expect(runContracts("triangle")).toMatchInlineSnapshot(`
      "proved triangle
      assumed: Numbers are integers, and no result passes 2^53
      assumed: Every caller of triangle establishes size >= 0
      JS.tla ran triangle through 8 states
      exit 0"
    `);
  });

  it("proves instanceof for a class that the thrown class extends", () => {
    expect(
      runContracts("lock", [
        { file: "lock.tla.ts", from: "instanceof lock.LockHeldError", to: "instanceof Error" },
      ]),
    ).toMatchInlineSnapshot(`
      "proved init
      proved withLock
      assumed: Numbers are integers, and no result passes 2^53
      assumed: Only this module's exported functions change its state
      JS.tla ran withLock through 197 states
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
        { file: "job.tla.ts", from: "WF(Finish)", to: "SF(Finish)" },
        {
          file: "job.tla.ts",
          from: "export const Completes",
          to: "export const NeverTwice = () => TLA.always(job.runs <= 1);\nexport const Completes",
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

  it("proves an equivalence and TLA.choose", () => {
    expect(
      runContracts("counter", [
        {
          file: "counter.tla.ts",
          from: RESET,
          to: "(_args, _pre: State, post: State) => post.count === TLA.choose(TLA.Nat, (value) => (value <= 0) === true)",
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
      "TlaTypeScriptError: counter.tla.ts:14:9 A formula calls Date.now, which isn't a formula or a TLA operator: tla-ts translates a formula to TLA+ and never runs it
      exit 255"
    `);
  });

  it("rejects [1].push(2) === 2", () => {
    expect(
      runContracts("counter", [
        { file: "counter.tla.ts", from: RESET, to: "() => [1].push(2) === 2" },
      ]),
    ).toMatchInlineSnapshot(`
      "TlaTypeScriptError: counter.tla.ts:14:9 A formula calls [1].push, which isn't a formula or a TLA operator: tla-ts translates a formula to TLA+ and never runs it
      exit 255"
    `);
  });

  it("rejects new Date(0).valueOf() === 0", () => {
    expect(
      runContracts("counter", [
        { file: "counter.tla.ts", from: RESET, to: "() => new Date(0).valueOf() === 0" },
      ]),
    ).toMatchInlineSnapshot(`
      "TlaTypeScriptError: counter.tla.ts:14:9 A formula calls new Date(0).valueOf, which isn't a formula or a TLA operator: tla-ts translates a formula to TLA+ and never runs it
      exit 255"
    `);
  });

  it("rejects counter.reset() === undefined", () => {
    expect(
      runContracts("counter", [
        { file: "counter.tla.ts", from: RESET, to: "() => counter.reset() === undefined" },
      ]),
    ).toMatchInlineSnapshot(`
      "TlaTypeScriptError: counter.tla.ts:14:9 A formula calls counter.reset, which isn't a formula or a TLA operator: tla-ts translates a formula to TLA+ and never runs it
      exit 255"
    `);
  });

  it("rejects { post.count; return true; }", () => {
    expect(
      runContracts("counter", [
        {
          file: "counter.tla.ts",
          from: RESET,
          to: "(_args, _pre: State, post: State) => { post.count; return true; }",
        },
      ]),
    ).toMatchInlineSnapshot(`
      "TlaTypeScriptError: counter.tla.ts:14:40 Write a formula as constants and one return: tla-ts translates it to TLA+ and never runs it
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
      "TlaTypeScriptError: counter.tla.ts:14:9 Write a formula as constants and one return: tla-ts translates it to TLA+ and never runs it
      exit 255"
    `);
  });
});

describe("a formula says what TLA+ says, or tla-ts rejects it", () => {
  it("rejects === on objects, which JavaScript compares by reference", () => {
    expect(
      runContracts("ledger", [
        {
          file: "ledger.tla.ts",
          from: "post.held === pre.held",
          to: "post.balances === pre.balances",
        },
      ]),
    ).toMatchInlineSnapshot(`
      "TlaTypeScriptError: ledger.tla.ts:47:9 JavaScript compares objects by reference, and TLA+ by value: write TLA.eq(post.balances, pre.balances)
      exit 255"
    `);
  });

  it("rejects /, which TLA+ rounds differently", () => {
    expect(
      runContracts("counter", [
        {
          file: "counter.tla.ts",
          from: RESET,
          to: "(_args, _pre: State, post: State) => post.count / 2 === 0",
        },
      ]),
    ).toMatchInlineSnapshot(`
      "TlaTypeScriptError: counter.tla.ts:14:40 JavaScript rounds / and % differently from TLA+: write TLA.div, TLA.mod or TLA.divide
      exit 255"
    `);
  });

  it.each([
    [
      "post.count / 2 === 0",
      "JavaScript rounds / and % differently from TLA+: write TLA.div, TLA.mod or TLA.divide",
    ],
    [
      "post.count % 2 === 0",
      "JavaScript rounds / and % differently from TLA+: write TLA.div, TLA.mod or TLA.divide",
    ],
    [
      "[post.count].slice(-1).length === 0",
      "JavaScript counts a negative index from the end and stops at the length: write TLA.SubSeq(values, first, last), which counts from 1",
    ],
    [
      "TLA.eq([1].with(0, 2), [2])",
      "JavaScript throws for an index outside the array, and TLA+ leaves the array as it is: write TLA.except(values, index, value)",
    ],
    [
      "[1].indexOf(post.count) === 0",
      "A formula calls [1].indexOf, which isn't a formula or a TLA operator: tla-ts translates a formula to TLA+ and never runs it",
    ],
    [
      "[post.count].includes(0.5)",
      "tla-ts reads a number literal as an integer below 2^53: write TLA.divide(a, b) or a ** b",
    ],
    [
      '`${post.count}` === "0"',
      "A formula uses `${post.count}`: tla-ts translates a formula to TLA+ and never runs it",
    ],
    [
      "TLA.isIn(TLA.Set(post.count) === TLA.Set(0), TLA.BOOLEAN)",
      "JavaScript compares objects by reference, and TLA+ by value: write TLA.eq(TLA.Set(post.count), TLA.Set(0))",
    ],
    ["(post.count & 1) === 0", "tla-ts can't translate post.count & 1 to TLA+"],
    ["post.count == 0", "tla-ts can't translate post.count == 0 to TLA+"],
    [
      "!post.count",
      "A formula uses !post.count: tla-ts translates a formula to TLA+ and never runs it",
    ],
    [
      "Boolean(post.count || true)",
      "A formula calls Boolean, which isn't a formula or a TLA operator: tla-ts translates a formula to TLA+ and never runs it",
    ],
    [
      "Object.is(post.count, 0)",
      "A formula calls Object.is, which isn't a formula or a TLA operator: tla-ts translates a formula to TLA+ and never runs it",
    ],
    [
      "Number.isInteger(post.count)",
      "A formula calls Number.isInteger, which isn't a formula or a TLA operator: tla-ts translates a formula to TLA+ and never runs it",
    ],
    ['"0" < "1"', 'tla-ts can\'t translate "0" < "1" to TLA+'],
  ])("rejects %s, which TLA+ reads differently or can't express", (formula, message) => {
    const output = runContracts("counter", [
      {
        file: "counter.tla.ts",
        from: RESET,
        to: `(_args, _pre: State, post: State) => ${formula}`,
      },
    ]);
    expect(output).toContain(` ${message}\n`);
    expect(output).toMatch(/exit 255$/);
  });

  it("rejects the module's own variable in a contract, which has two states", () => {
    expect(
      runContracts("counter", [
        { file: "counter.tla.ts", from: RESET, to: "() => counter.count === 0" },
      ]),
    ).toMatchInlineSnapshot(`
      "TlaTypeScriptError: counter.tla.ts:14:9 Read count from pre or post: counter.count doesn't say which state it means
      exit 255"
    `);
  });

  it("rejects a state from outside a temporal operator", () => {
    expect(
      runContracts("job", [
        {
          file: "job.tla.ts",
          from: 'export const Completes = () => TLA.eventually((state: State) => state.status === "done");',
          to: 'export const Completes = (state: State) => TLA.eventually((_later: State) => state.status === "done");',
        },
      ]),
    ).toMatchInlineSnapshot(`
      "TlaTypeScriptError: job.tla.ts:28:78 tla-ts can't read state here: it knows the state, the constants, and the parameters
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
      tla-ts also ran the module's code, and stopped: lock.ts:6:34 tla-ts can't prove a value of type a function
      exit 255"
    `);
  });

  it("proves two names for an object that changes in place", () => {
    expect(
      runContracts("ledger", [
        {
          file: "ledger.ts",
          from: "  balances[id] -= amount;",
          to: "  const shared = balances;\n  shared[id] -= amount;",
        },
      ]),
    ).toMatchInlineSnapshot(`
      "proved init
      proved deposit
      proved withdraw
      proved transfer
      proved Solvent
      proved Backed
      assumed: Numbers are integers, and no result passes 2^53
      assumed: Only this module's exported functions change its state
      JS.tla ran deposit, withdraw, transfer through 1156 states with the clock stopped
      exit 0"
    `);
  });

  it("fails a thrown string, which could pass for the class it names", () => {
    expect(
      runContracts("ledger", [
        {
          file: "ledger.ts",
          from: 'new RangeError("A deposit must be positive")',
          to: '"RangeError"',
        },
      ]),
    ).toMatchInlineSnapshot(`
      "proved init
      failed deposit
        ledger.tla.ts:21 deposit can break exit.error instanceof RangeError when it throws
      proved withdraw
      proved transfer
      blocked Solvent: it relies on deposit
      blocked Backed: it relies on deposit
      assumed: Numbers are integers, and no result passes 2^53
      assumed: Only this module's exported functions change its state
      JS.tla ran deposit, withdraw, transfer through 1156 states with the clock stopped
      exit 12"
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
      tla-ts also ran the module's code, and stopped: counter.ts:7:12 tla-ts can't prove a call of reset, which the module assigns again
      exit 255"
    `);
  });

  it("rejects a loop whose condition has no measure", () => {
    expect(
      runContracts("largest", [
        { file: "largest.ts", from: "index < values.length", to: "index !== values.length" },
      ]),
    ).toMatchInlineSnapshot(`
      "TlaTypeScriptError: largest.ts:3:23 tla-ts proves that a loop ends by the distance between the two sides of its condition: compare a counter with <, <=, > or >=
      tla-ts also ran the module's code, and stopped: largest.ts:1:14 tla-ts can't prove a value of type readonly number[] through a package's code
      exit 255"
    `);
  });
});
