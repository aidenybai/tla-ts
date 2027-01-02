import { cpSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { createCliHarness } from "./cli-harness";

const harness = createCliHarness();
const contracts = realpathSync(join(harness.fixtures, "contracts"));

const runTrace = (name: string, steps: readonly object[]) => {
  writeFileSync(join(contracts, "trace.json"), JSON.stringify(steps));
  const result = harness.runCliWith(contracts, [`${name}.tla.ts`, "--trace", "trace.json"]);
  return `${result.stdout}${result.stderr}exit ${result.status}`;
};

const getLedger = (alice: number, bob: number, transfers: number) => ({
  balances: { alice, bob, carol: 0 },
  transfers,
});

const DEPOSIT = { action: "deposit", args: ["alice", 500], state: getLedger(500, 0, 0) };
const TRANSFER = {
  action: "transfer",
  args: ["alice", "bob", 200],
  returns: true,
  state: getLedger(300, 200, 1),
};

describe("a trace of a module with contracts", () => {
  it("accepts calls that keep to their contracts, by either name", () => {
    expect(
      runTrace("counter", [
        { count: 0 },
        { action: "increment", args: [4], state: { count: 4 } },
        { action: "Reset", state: { count: 0 } },
      ]),
    ).toBe("The contracts allow the trace: all of its 3 steps keep to them.\nexit 0");
  });

  it("rejects a call that breaks its contract", () => {
    expect(
      runTrace("counter", [{ count: 0 }, { action: "increment", args: [4], state: { count: 5 } }]),
    )
      .toBe(`Error: The contract of increment doesn't allow the call from step 0 of the trace to step 1.
Step 1 of the trace:
increment(4)
count = 5
exit 15`);
  });

  it("rejects a first state that Init doesn't allow", () => {
    expect(runTrace("counter", [{ state: { count: 2 } }])).toContain(
      "Error: Init doesn't allow step 0 of the trace.",
    );
  });

  it("rejects a throw that no contract allows, and accepts one that a contract asks for", () => {
    const refused = { action: "deposit", args: ["bob", 0], state: getLedger(500, 0, 0) };
    const start = [getLedger(0, 0, 0), DEPOSIT];
    expect(runTrace("ledger", [...start, { ...refused, throws: "RangeError" }])).toContain(
      "exit 0",
    );
    for (const step of [
      refused,
      { ...refused, throws: "TypeError" },
      { ...DEPOSIT, throws: "RangeError" },
    ]) {
      expect(runTrace("ledger", [...start, step])).toContain("exit 15");
    }
  });

  it("checks a field that no code holds where the trace has it", () => {
    const start = getLedger(0, 0, 0);
    expect(runTrace("ledger", [start, DEPOSIT, TRANSFER])).toBe(
      "The trace leaves out held, so tla-ts doesn't check what the contracts say about it\nThe contracts allow the trace: all of its 3 steps keep to them.\nexit 0",
    );
    const withHeld = (step: typeof DEPOSIT, held: number) => ({
      ...step,
      state: { ...step.state, held },
    });
    const first = { ...start, held: 0 };
    expect(runTrace("ledger", [first, withHeld(DEPOSIT, 500), withHeld(TRANSFER, 500)])).toBe(
      "The contracts allow the trace: all of its 3 steps keep to them.\nexit 0",
    );
    expect(runTrace("ledger", [first, withHeld(DEPOSIT, 400)])).toContain(
      "Error: The contract of deposit doesn't allow",
    );
  });

  it("checks how a call used the function it was given", () => {
    const call = {
      action: "withLock",
      args: [null, 3],
      calls: [{ args: [3], returns: 7 }],
      returns: 7,
      state: { isHeld: false },
    };
    expect(runTrace("lock", [{ isHeld: false }, call])).toContain("exit 0");
    expect(runTrace("lock", [{ isHeld: false }, { ...call, returns: 8 }])).toContain("exit 15");
    expect(runTrace("lock", [{ isHeld: false }, { ...call, calls: [] }])).toContain("exit 15");
    expect(runTrace("lock", [{ isHeld: false }, { ...call, calls: undefined }])).toContain(
      "Step 1 of the trace doesn't say how withLock called its function.",
    );
  });

  it("tells a thrown number from a thrown error", () => {
    const start = { isHeld: false };
    const call = {
      action: "withLock",
      args: [null, 3],
      calls: [{ args: [3], throws: 7 }],
      state: start,
    };
    expect(runTrace("lock", [start, { ...call, throws: 7 }])).toContain("exit 0");
    expect(runTrace("lock", [start, { ...call, throws: "LockHeldError" }])).toContain(
      "Error: The contract of withLock doesn't allow the call from step 0 of the trace to step 1",
    );
    const held = { isHeld: true };
    const refused = { ...call, calls: [], state: held };
    expect(runTrace("lock", [held, { ...refused, throws: 7 }])).toContain("exit 15");
  });

  it("names the invariant that a state breaks", () => {
    const directory = join(contracts, "broken");
    mkdirSync(directory);
    cpSync(join(contracts, "counter.ts"), join(directory, "counter.ts"));
    writeFileSync(
      join(directory, "counter.tla.ts"),
      `import * as counter from "./counter";
import { TLA } from "tla";
type State = typeof counter;
export const Init = (state: State) => state.count === 0;
export const Increment = TLA.contract(counter.increment, ([n], pre: State, post: State) =>
  n > 0 ? post.count === pre.count + n : post.count === pre.count,
);
export const Small = (state: State) => state.count < 5;
`,
    );
    writeFileSync(
      join(directory, "trace.json"),
      JSON.stringify([
        { count: 0 },
        { action: "increment", args: [4], state: { count: 4 } },
        { action: "increment", args: [4], state: { count: 8 } },
        { action: "increment", args: [4], state: { count: 9 } },
      ]),
    );
    const result = harness.runCliWith(directory, ["counter.tla.ts", "--trace", "trace.json"]);
    expect(result.stdout).toBe("Error: Invariant Small is violated at step 2 of the trace.\n");
    expect(result.status).toBe(12);
  });

  it.each<[string, string, object[], string]>([
    ["no call", "counter", [{ count: 0 }, { count: 0 }], "Step 1 of the trace names no call."],
    [
      "a function without a contract",
      "counter",
      [{ count: 0 }, { action: "double", state: { count: 0 } }],
      "The calls with one are increment, reset.",
    ],
    [
      "too few arguments",
      "counter",
      [{ count: 0 }, { action: "increment", state: { count: 0 } }],
      "Step 1 of the trace calls increment with 0 arguments, and it takes 1.",
    ],
    [
      "part of a state",
      "ledger",
      [{ balances: { alice: 0, bob: 0, carol: 0 } }],
      "Step 0 of the trace leaves out transfers.",
    ],
    [
      "no result where the contract reads it",
      "ledger",
      [getLedger(0, 0, 0), DEPOSIT, { ...TRANSFER, returns: undefined }],
      "Step 2 of the trace doesn't say how transfer ended",
    ],
    [
      "a fraction",
      "counter",
      [{ count: 1.5 }],
      "The variable count in step 0 of the trace holds 1.5",
    ],
  ])("exits with 255 for %s", (_name, contract, steps, message) => {
    const output = runTrace(contract, steps);
    expect(output).toContain(message);
    expect(output).toContain("exit 255");
  });

  it("rejects a value of another type than the module holds", () => {
    const directory = join(contracts, "typed");
    mkdirSync(directory);
    writeFileSync(
      join(directory, "typed.ts"),
      `export let list: number[] = [];
export let total = 0n;
export let text = "1";
export const add = (n: bigint): void => {
  total += n;
};
`,
    );
    writeFileSync(
      join(directory, "typed.tla.ts"),
      `import * as typed from "./typed";
import { TLA } from "tla";
type State = typeof typed;
export const Init = (state: State) => state.list.length === 0 && state.text === "1";
export const Add = TLA.contract(typed.add, ([n], pre: State, post: State, exit) =>
  exit.ok && TLA.eq(post, { ...pre, total: pre.total + n }),
);
`,
    );
    const start = { list: [], total: "0n", text: "1" };
    const call = { action: "add", args: ["2n"], state: { ...start, total: "2n" } };
    const run = (steps: readonly object[]) => {
      writeFileSync(join(directory, "trace.json"), JSON.stringify(steps));
      const result = harness.runCliWith(directory, ["typed.tla.ts", "--trace", "trace.json"]);
      return `${result.stdout}${result.stderr}exit ${result.status}`;
    };
    expect(run([start, call])).toBe(
      "The contracts allow the trace: all of its 2 steps keep to them.\nexit 0",
    );
    for (const steps of [
      [{ ...start, list: {} }],
      [{ ...start, total: 0 }],
      [{ ...start, text: 1 }],
      [start, { ...call, args: [2] }],
      [start, { ...call, returns: "undefined" }],
      [start, { ...call, returns: null }],
    ]) {
      expect(run(steps)).toMatch(/exit (15|255)$/);
      expect(run(steps)).not.toContain("allow the trace");
    }
  });

  it("rejects a result of another type", () => {
    const output = runTrace("ledger", [
      getLedger(0, 0, 0),
      DEPOSIT,
      { ...TRANSFER, returns: "yes" },
    ]);
    expect(output).toContain(
      "Error: Step 2 of the trace holds a value that its type doesn't have.",
    );
    expect(output).toContain("exit 15");
  });
});
