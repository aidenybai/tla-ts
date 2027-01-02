import { describe, expect, it } from "vite-plus/test";
import { createContractRunner } from "./contracts-harness";

const runContracts = createContractRunner();

const WITHDRAW = `export const Withdraw = TLA.contract(
  ledger.withdraw,
  ([id, amount], pre: State, post: State, exit) =>
    amount > 0 && pre.balances[id] >= amount
      ? exit.ok &&
        exit.value &&
        TLA.eq(post, { ...pre, balances: credit(pre, id, -amount), held: pre.held - amount })
      : exit.ok && !exit.value && TLA.eq(post, pre),
);`;

describe("a contract file reports the clause that the module breaks", () => {
  it("gives a call that adds too much", () => {
    expect(
      runContracts("counter", [{ file: "counter.ts", from: "count += n", to: "count += n + 1" }]),
    ).toMatchInlineSnapshot(`
      "proved init
      failed increment
        counter.tla.ts:9 increment can break post.count === pre.count + n when it returns
        counter.ts:3 A run of the module breaks Increment: increment(1) returns undefined
      proved reset
      blocked NonNegative: it relies on increment
      assumed: Numbers are integers, and no result passes 2^53
      assumed: Only this module's exported functions change its state
      JS.tla ran increment, reset through 6 states
      exit 12"
    `);
  });

  it("blocks transfer when withdraw is wrong", () => {
    expect(
      runContracts("ledger", [
        { file: "ledger.ts", from: "balances[id] -= amount", to: "balances[id] -= amount + 1" },
      ]),
    ).toMatchInlineSnapshot(`
      "proved init
      proved deposit
      failed withdraw
        ledger.tla.ts:30 withdraw can break TLA.eq(post, { ...pre, balances: credit(pre, id, -amount), held: pre.held - amount }) when it returns
        ledger.ts:12 A run of the module breaks Withdraw: deposit("alice", 1) returns undefined, then withdraw("alice", 1) returns TRUE
      blocked transfer: it relies on withdraw
      blocked Solvent: it relies on withdraw, transfer
      blocked Backed: it relies on withdraw, transfer
      assumed: Numbers are integers, and no result passes 2^53
      assumed: Only this module's exported functions change its state
      JS.tla ran deposit, withdraw, transfer through 245 states
      exit 12"
    `);
  });

  it("fails transfer when withdraw has no contract", () => {
    expect(runContracts("ledger", [{ file: "ledger.tla.ts", from: WITHDRAW, to: "" }]))
      .toMatchInlineSnapshot(`
      "proved init
      failed withdraw
        ledger.ts:12 withdraw changes the state and has no contract: export const … = TLA.contract(withdraw, …)
      proved deposit
      failed transfer
        ledger.ts:19 transfer calls withdraw, which changes the state and has no contract: export const … = TLA.contract(withdraw, …)
      blocked Solvent: it relies on withdraw, transfer
      blocked Backed: it relies on withdraw, transfer
      assumed: Numbers are integers, and no result passes 2^53
      assumed: Only this module's exported functions change its state
      JS.tla ran deposit, transfer through 925 states
      exit 12"
    `);
  });

  it("fails transfer when it doesn't compare the accounts", () => {
    expect(runContracts("ledger", [{ file: "ledger.ts", from: "from === to || ", to: "" }]))
      .toMatchInlineSnapshot(`
      "proved init
      proved deposit
      proved withdraw
      failed transfer
        ledger.tla.ts:48 transfer can break !exit.value when it returns
        ledger.tla.ts:48 transfer can break TLA.eq(post, pre) when it returns
        ledger.ts:18 A run of the module breaks Transfer: deposit("alice", 1) returns undefined, then transfer("alice", "alice", 1) returns TRUE
      blocked Solvent: it relies on transfer
      blocked Backed: it relies on transfer
      assumed: Numbers are integers, and no result passes 2^53
      assumed: Only this module's exported functions change its state
      JS.tla ran deposit, withdraw, transfer through 290 states
      exit 12"
    `);
  });

  it("fails a contract that leaves a variable open", () => {
    expect(
      runContracts("ledger", [
        {
          file: "ledger.tla.ts",
          from: "        post.transfers === pre.transfers + 1 &&\n",
          to: "",
        },
      ]),
    ).toMatchInlineSnapshot(`
      "proved init
      proved deposit
      proved withdraw
      failed transfer
        ledger.tla.ts:34 Transfer doesn't say what transfers becomes in every case: say what post.transfers is
      blocked Solvent: it relies on transfer
      blocked Backed: it relies on transfer
      assumed: Numbers are integers, and no result passes 2^53
      assumed: Only this module's exported functions change its state
      JS.tla ran deposit, withdraw, transfer through 1156 states
      exit 12"
    `);
  });

  it("fails a throw that the contract leaves out", () => {
    expect(
      runContracts("ledger", [
        { file: "ledger.tla.ts", from: "!exit.ok && exit.error instanceof RangeError && ", to: "" },
      ]),
    ).toMatchInlineSnapshot(`
      "proved init
      failed deposit
        ledger.tla.ts:18 deposit can throw where its contract doesn't mention exit
        ledger.ts:7 A run of the module breaks Deposit: deposit("alice", -3) throws "RangeError"
      proved withdraw
      blocked transfer: it relies on deposit
      blocked Solvent: it relies on deposit, transfer
      blocked Backed: it relies on deposit, transfer
      assumed: Numbers are integers, and no result passes 2^53
      assumed: Only this module's exported functions change its state
      JS.tla ran deposit, withdraw, transfer through 2 states
      exit 12"
    `);
  });

  it("fails an invariant over a ghost that a contract doesn't update", () => {
    expect(
      runContracts("ledger", [
        {
          file: "ledger.tla.ts",
          from: "held: pre.held + amount",
          to: "held: pre.held",
        },
      ]),
    ).toMatchInlineSnapshot(`
      "proved init
      proved deposit
      proved withdraw
      proved transfer
      proved Solvent
      failed Backed
        ledger.tla.ts:17 Deposit can make Backed false
      assumed: Numbers are integers, and no result passes 2^53
      assumed: Only this module's exported functions change its state
      JS.tla ran deposit, withdraw, transfer through 1156 states
      exit 12"
    `);
  });

  it("fails a lock that a throwing callback leaves held", () => {
    expect(
      runContracts("lock", [
        { file: "lock.ts", from: "  } finally {\n    isHeld = false;", to: "  } finally {" },
      ]),
    ).toMatchInlineSnapshot(`
      "proved init
      failed withLock
        lock.tla.ts:13 withLock can break !post.isHeld when it returns
        lock.tla.ts:13 withLock can break !post.isHeld when it throws
        lock.ts:5 A run of the module breaks WithLock: withLock(-3) throws -3
      assumed: Numbers are integers, and no result passes 2^53
      assumed: Only this module's exported functions change its state
      JS.tla ran withLock through 2 states
      exit 12"
    `);
  });

  it("fails a function that throws an error where its callback threw a number", () => {
    const output = runContracts("lock", [
      {
        file: "lock.ts",
        from: "  } finally {",
        to: '  } catch {\n    throw new LockHeldError("The task failed");\n  } finally {',
      },
    ]);
    expect(output).toContain(
      'A run of the module breaks WithLock: withLock(-3) throws "LockHeldError"',
    );
    expect(output).toContain("exit 12");
  });

  it("fails a contract that asks for an error where the callback threw a number", () => {
    const output = runContracts("lock", [
      {
        file: "lock.tla.ts",
        from: "!post.isHeld && ",
        to: "!post.isHeld && (exit.ok || exit.error instanceof lock.LockHeldError) && ",
      },
    ]);
    expect(output).toContain("A run of the module breaks WithLock: withLock(-3) throws -3");
    expect(output).toContain("exit 12");
  });

  it("compares a value whose generic type grows without end", () => {
    const output = runContracts("lock", [
      {
        file: "lock.tla.ts",
        from: "type State = typeof lock;",
        to: `type State = typeof lock;
interface Grow<Item> {
  readonly code: number;
  readonly next?: Grow<readonly Item[]>;
  readonly item?: Item;
}
const wrap = (code: number): Grow<number> => ({ code });`,
      },
      {
        file: "lock.tla.ts",
        from: "!post.isHeld && ",
        to: "!post.isHeld && TLA.eq(wrap(attempt), { code: attempt }) && ",
      },
    ]);
    expect(output).toContain("proved withLock");
    expect(output).toContain("exit 0");
  });

  it("tells a number from an error deep inside a nested value", () => {
    const output = runContracts("lock", [
      {
        file: "lock.tla.ts",
        from: "type State = typeof lock;",
        to: `type State = typeof lock;
interface Report {
  readonly body: { readonly entries: readonly { readonly reason: unknown }[] };
}
const report = (reason: unknown): Report => ({ body: { entries: [{ reason }] } });`,
      },
      {
        file: "lock.tla.ts",
        from: "!post.isHeld && ",
        to: '!post.isHeld && (exit.ok || TLA.eq(report(exit.error), report("LockHeldError"))) && ',
      },
    ]);
    expect(output).toContain("A run of the module breaks WithLock: withLock(-3) throws -3");
    expect(output).toContain("exit 12");
  });

  it("still stops at a formula that TLC can't evaluate", () => {
    expect(
      runContracts("lock", [
        {
          file: "lock.tla.ts",
          from: "TLA.eq(task, [{ args: [attempt], exit }])",
          to: "TLA.exists(task, (call) => TLA.eq(call.exit, exit))",
        },
      ]),
    ).toContain("TLC encountered a non-enumerable quantifier bound");
  });

  it("fails a callback that gets another argument", () => {
    expect(
      runContracts("lock", [{ file: "lock.ts", from: "task(attempt)", to: "task(attempt + 1)" }]),
    ).toMatchInlineSnapshot(`
      "proved init
      failed withLock
        lock.tla.ts:13 withLock can break TLA.eq(task, [{ args: [attempt], exit }]) when it returns
        lock.tla.ts:13 withLock can break TLA.eq(task, [{ args: [attempt], exit }]) when it throws
        lock.ts:5 A run of the module breaks WithLock: withLock(-3) throws -3
      assumed: Numbers are integers, and no result passes 2^53
      assumed: Only this module's exported functions change its state
      JS.tla ran withLock through 2 states
      exit 12"
    `);
  });

  it("fails a callback that the contract leaves out", () => {
    expect(
      runContracts("lock", [
        {
          file: "lock.tla.ts",
          from: "!post.isHeld && TLA.eq(task, [{ args: [attempt], exit }])",
          to: "!post.isHeld",
        },
      ]),
    ).toMatchInlineSnapshot(`
      "proved init
      failed withLock
        lock.tla.ts:11 withLock can call task where its contract doesn't mention task
        lock.tla.ts:11 withLock can throw where its contract doesn't mention exit
        lock.ts:5 A run of the module breaks WithLock: withLock(-3) throws -3
      assumed: Numbers are integers, and no result passes 2^53
      assumed: Only this module's exported functions change its state
      JS.tla ran withLock through 2 states
      exit 12"
    `);
  });

  it("names the facts it knows about a loop when a contract needs TLA.loopInvariant", () => {
    expect(
      runContracts("triangle", [
        {
          file: "triangle.tla.ts",
          from: "2 * locals.total === locals.index * (locals.index - 1)",
          to: "locals.total >= 0",
        },
      ]),
    ).toMatchInlineSnapshot(`
      "failed triangle
        triangle.tla.ts:16 triangle can break 2 * exit.value === size * (size + 1) when it returns
        triangle.ts:1 tla-ts knows only this about the loop: index >= 1, index <= size + 1, exit.ok so far. Add what is missing with TLA.loopInvariant(triangle, …)
      assumed: Numbers are integers, and no result passes 2^53
      assumed: Every caller of triangle establishes size >= 0
      JS.tla ran triangle through 8 states
      exit 12"
    `);
  });

  it("fails a loop that reads past the end", () => {
    expect(
      runContracts("largest", [
        { file: "largest.ts", from: "index < values", to: "index <= values" },
      ]),
    ).toMatchInlineSnapshot(`
      "failed largest
        largest.ts:4 values[index] can read outside the array
        largest.tla.ts:9 largest can break values.every((value) => value <= exit.value) when it returns
        largest.tla.ts:10 largest can break values.some((value) => value === exit.value) when it returns
        largest.ts:1 tla-ts knows only this about the loop: index >= 1, index <= values.length + 1, exit.ok so far. Add what is missing with TLA.loopInvariant(largest, …)
      assumed: Numbers are integers, and no result passes 2^53
      assumed: Every caller of largest establishes values.length > 0
      JS.tla ran largest through 401 states
      exit 12"
    `);
  });

  it("fails a loop invariant that the first iteration breaks", () => {
    expect(
      runContracts("largest", [
        {
          file: "largest.tla.ts",
          from: "export const",
          to: `TLA.loopInvariant(
  subject.largest,
  ([values], _pre, _post, locals: { best: number; index: number }) =>
    values.every((value, seen) => seen > locals.index || value <= locals.best),
);
export const`,
        },
      ]),
    ).toMatchInlineSnapshot(`
      "failed largest
        largest.tla.ts:7 The loop invariant values.every((value, seen) => seen > locals.index || value <= locals.best) can be false when the loop starts
        largest.tla.ts:7 The loop invariant values.every((value, seen) => seen > locals.index || value <= locals.best) can become false in an iteration
        largest.ts:1 tla-ts knows only this about the loop: index >= 1, index <= values.length, exit.ok so far, values.every((value) => value <= exit.value) so far, values.some((value) => value === exit.value) so far. Add what is missing with TLA.loopInvariant(largest, …)
      assumed: Numbers are integers, and no result passes 2^53
      assumed: Every caller of largest establishes values.length > 0
      JS.tla ran largest through 401 states
      exit 12"
    `);
  });

  it("fails a loop that never ends", () => {
    expect(runContracts("largest", [{ file: "largest.ts", from: "index += 1", to: "index += 0" }]))
      .toMatchInlineSnapshot(`
      "failed largest
        largest.ts:3 values.length - index may not decrease towards 0 in an iteration, so the loop may not end
        largest.tla.ts:10 largest can break values.some((value) => value === exit.value) when it returns
        largest.ts:1 tla-ts knows only this about the loop: index >= 1, index <= values.length, exit.ok so far, values.every((value) => value <= exit.value) so far. Add what is missing with TLA.loopInvariant(largest, …)
      assumed: Numbers are integers, and no result passes 2^53
      assumed: Every caller of largest establishes values.length > 0
      JS.tla ran largest through 9 states
      JS.tla stopped: The first argument of Assert evaluated to FALSE; the second argument was:
      "A loop never ends: its iterations repeat a state"
      exit 12"
    `);
  });

  it("fails liveness without fairness", () => {
    expect(runContracts("job", [{ file: "job.tla.ts", from: " && TLA.WF(Finish)", to: "" }]))
      .toMatchInlineSnapshot(`
      "proved init
      proved start
      proved finish
      proved RunsOnce
      proved Starts
      failed Finishes
        job.tla.ts:27 Finishes doesn't follow from the fair actions and the properties before it
      failed Completes
        job.tla.ts:28 Completes doesn't follow from the fair actions and the properties before it
      assumed: Numbers are integers, and no result passes 2^53
      assumed: Only this module's exported functions change its state
      assumed: Something keeps calling start while it can change the state
      JS.tla ran start, finish through 7 states
      exit 13"
    `);
  });

  it("fails a fair contract that lets the module do nothing", () => {
    expect(
      runContracts("job", [
        {
          file: "job.tla.ts",
          from: 'TLA.eq(post, { ...pre, status: "done" })',
          to: '(TLA.eq(post, { ...pre, status: "done" }) || TLA.eq(post, pre))',
        },
        {
          file: "job.ts",
          from: 'status === "running") status',
          to: 'status === "running" && runs > 1) status',
        },
      ]),
    ).toMatchInlineSnapshot(`
      "proved init
      proved start
      failed finish
        job.tla.ts:15 finish can leave the state as it was where its contract lets it change, so fairness wouldn't make it progress
      blocked RunsOnce: it relies on finish
      blocked Starts: it relies on finish, RunsOnce
      blocked Finishes: it relies on finish, RunsOnce
      failed Completes
        job.tla.ts:28 Completes doesn't follow from the fair actions and the properties before it
      assumed: Numbers are integers, and no result passes 2^53
      assumed: Only this module's exported functions change its state
      assumed: Something keeps calling start while it can change the state
      assumed: Something keeps calling finish while it can change the state
      JS.tla ran start, finish through 7 states
      exit 12"
    `);
  });

  it("fails always for a formula that starts false", () => {
    expect(
      runContracts("job", [
        {
          file: "job.tla.ts",
          from: "TLA.eventually(",
          to: "TLA.always(",
        },
      ]),
    ).toMatchInlineSnapshot(`
      "proved init
      proved start
      proved finish
      proved RunsOnce
      proved Starts
      proved Finishes
      failed Completes
        job.tla.ts:28 Completes doesn't follow from the fair actions and the properties before it
      assumed: Numbers are integers, and no result passes 2^53
      assumed: Only this module's exported functions change its state
      assumed: Something keeps calling start while it can change the state
      assumed: Something keeps calling finish while it can change the state
      JS.tla ran start, finish through 7 states
      exit 13"
    `);
  });

  it("fails a choose that allows another value", () => {
    expect(
      runContracts("counter", [
        {
          file: "counter.tla.ts",
          from: "post.count === 0",
          to: "post.count === TLA.choose(TLA.Nat, (value) => value <= 1)",
        },
      ]),
    ).toMatchInlineSnapshot(`
      "proved init
      proved increment
      failed reset
        counter.tla.ts:14 reset can break post.count === TLA.choose(TLA.Nat, (value) => value <= 1) when it returns
      blocked NonNegative: it relies on reset
      assumed: Numbers are integers, and no result passes 2^53
      assumed: Only this module's exported functions change its state
      JS.tla ran increment through 36 states
      JS.tla skipped reset, whose contracts it can't evaluate
      exit 12"
    `);
  });
});

describe("the replay of one call after another", () => {
  const RESET = "export const reset = () => {\n  count = 0;\n};";
  const NON_NEGATIVE = "export const NonNegative = () => counter.count >= 0;";

  const runCounterWith = (code: string, contracts: string) =>
    runContracts("counter", [
      { file: "counter.ts", from: RESET, to: `${RESET}\n${code}` },
      { file: "counter.tla.ts", from: NON_NEGATIVE, to: `${NON_NEGATIVE}\n${contracts}` },
    ]);

  it("finds a bug after one certain first call", () => {
    expect(
      runCounterWith(
        "export const read = () => (count === 2 ? 0 : count);",
        "export const Read = TLA.contract(counter.read, (_args, pre: State, _post: State, exit) => exit.ok && exit.value === pre.count);",
      ),
    ).toContain(
      "A run of the module breaks Read: increment(2) returns undefined, then read() returns 0\n",
    );
  });

  it("finds a bug in state that an error's class keeps to itself", () => {
    expect(
      runCounterWith(
        `export class FullError extends Error {
  static thrown = 0;
  constructor(message: string) {
    super(message);
    FullError.thrown += 1;
    if (FullError.thrown > 1) throw new TypeError(message);
  }
}
export const reject = (): void => {
  throw new FullError("Full");
};`,
        "export const Reject = TLA.contract(counter.reject, (_args, pre: State, post: State, exit) => !exit.ok && exit.error instanceof counter.FullError && post.count === pre.count);",
      ),
    ).toContain(
      'A run of the module breaks Reject: reject() throws "FullError", then reject() throws "TypeError"\n',
    );
  });

  it("finds a bug in an argument that the module keeps", () => {
    expect(
      runContracts("counter", [
        {
          file: "counter.ts",
          from: RESET,
          to: `${RESET}
export let last: { readonly size: number } = { size: 0 };
export const keep = (value: { readonly size: number }) => {
  last = value;
};
export const read = () => (last.size === 2 ? 0 : last.size);`,
        },
        {
          file: "counter.tla.ts",
          from: "state.count === 0",
          to: "state.count === 0 && state.last.size === 0",
        },
        {
          file: "counter.tla.ts",
          from: NON_NEGATIVE,
          to: `${NON_NEGATIVE}
export const Keep = TLA.contract(counter.keep, ([value], pre: State, post: State) => TLA.eq(post, { ...pre, last: value }));
export const Read = TLA.contract(counter.read, (_args, pre: State, _post: State, exit) => exit.ok && exit.value === pre.last.size);`,
        },
      ]),
    ).toContain(
      "A run of the module breaks Read: keep([size |-> 2]) returns undefined, then read() returns 0\n",
    );
  });
});
