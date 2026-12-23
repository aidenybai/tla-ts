import { describe, expect, it } from "vite-plus/test";
import { createContractRunner } from "./contracts-harness";

const runContracts = createContractRunner();

describe("a contract file reports the clause that the module breaks", () => {
  it("gives a call that adds too much", () => {
    expect(
      runContracts("counter", [{ file: "counter.ts", from: "count += n", to: "count += n + 1" }]),
    ).toMatchInlineSnapshot(`
      "proved init
      failed increment
        counter.tla.ts:6 increment can break next(counter.count) === counter.count + n when it returns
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
        ledger.tla.ts:27 withdraw can break next(ledger.balances) === Credited(id, -amount) when it returns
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
    expect(
      runContracts("ledger", [{ file: "ledger.tla.ts", from: "withdraw: Withdraw, ", to: "" }]),
    ).toMatchInlineSnapshot(`
      "proved init
      failed withdraw
        ledger.ts:12 withdraw changes the state and has no contract: add it to prove()'s actions
      proved deposit
      failed transfer
        ledger.ts:19 transfer calls withdraw, which changes the state and has no contract: add withdraw to prove()'s actions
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
        ledger.tla.ts:43 transfer can break returns(false) when it returns
        ledger.tla.ts:43 transfer can break unchanged(ledger.balances, ledger.transfers, held) when it returns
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
          from: "      next(ledger.transfers) === ledger.transfers + 1 &&\n",
          to: "",
        },
      ]),
    ).toMatchInlineSnapshot(`
      "proved init
      proved deposit
      proved withdraw
      failed transfer
        ledger.tla.ts:33 Transfer doesn't say what transfers becomes in every case: add next(…) === … or unchanged(…)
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
        { file: "ledger.tla.ts", from: "throws(RangeError) && unchanged", to: "unchanged" },
      ]),
    ).toMatchInlineSnapshot(`
      "proved init
      failed deposit
        ledger.tla.ts:18 deposit can throw where its contract has no throws(…)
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
          from: "next(held) === held + amount",
          to: "next(held) === held",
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
        lock.tla.ts:9 withLock can break next(lock.isHeld) === false when it returns
        lock.tla.ts:9 withLock can break next(lock.isHeld) === false when it throws
        lock.ts:5 A run of the module breaks WithLock: withLock(-3) returns -3
      assumed: Numbers are integers, and no result passes 2^53
      assumed: Only this module's exported functions change its state
      JS.tla ran withLock through 2 states
      exit 12"
    `);
  });

  it("fails a callback that gets another argument", () => {
    expect(
      runContracts("lock", [{ file: "lock.ts", from: "task(attempt)", to: "task(attempt + 1)" }]),
    ).toMatchInlineSnapshot(`
      "proved init
      failed withLock
        lock.tla.ts:10 withLock can break calls(task, [attempt], { returns: (value) => returns(value), throws: (error) => throws(error), }) when it returns
        lock.tla.ts:10 withLock can break calls(task, [attempt], { returns: (value) => returns(value), throws: (error) => throws(error), }) when it throws
        lock.ts:5 A run of the module breaks WithLock: withLock(-3) returns -3
      assumed: Numbers are integers, and no result passes 2^53
      assumed: Only this module's exported functions change its state
      JS.tla ran withLock through 2 states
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
        largest.tla.ts:15 The loop invariant index <= values.length can become false in an iteration
        largest.tla.ts:17 The loop invariant exists(domain(values), (seen) => values[seen] === best) can become false in an iteration
      assumed: Numbers are integers, and no result passes 2^53
      assumed: Every caller of largest establishes values.length > 0
      JS.tla ran largest through 401 states
      exit 12"
    `);
  });

  it("fails a loop invariant that the first iteration breaks", () => {
    expect(
      runContracts("largest", [
        { file: "largest.tla.ts", from: "seen < index", to: "seen <= index" },
      ]),
    ).toMatchInlineSnapshot(`
      "failed largest
        largest.tla.ts:16 The loop invariant forall(domain(values), (seen) => implies(seen <= index, values[seen] <= best)) can be false when the loop starts
        largest.tla.ts:16 The loop invariant forall(domain(values), (seen) => implies(seen <= index, values[seen] <= best)) can become false in an iteration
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
        largest.tla.ts:18 values.length - index may not decrease towards 0 in an iteration, so the loop may not end
      assumed: Numbers are integers, and no result passes 2^53
      assumed: Every caller of largest establishes values.length > 0
      JS.tla ran largest through 9 states
      JS.tla stopped: The first argument of Assert evaluated to FALSE; the second argument was:
      "A loop never ends: its iterations repeat a state"
      exit 12"
    `);
  });

  it("fails liveness without fairness", () => {
    expect(runContracts("job", [{ file: "job.tla.ts", from: ", wf(Finish)", to: "" }]))
      .toMatchInlineSnapshot(`
      "proved init
      proved start
      proved finish
      proved RunsOnce
      proved Starts
      failed Finishes
        job.tla.ts:19 Finishes doesn't follow from the fair actions and the properties before it
      failed Completes
        job.tla.ts:20 Completes doesn't follow from the fair actions and the properties before it
      assumed: Numbers are integers, and no result passes 2^53
      assumed: Only this module's exported functions change its state
      assumed: Something keeps calling start while it can change the state
      JS.tla ran start, finish through 6 states
      exit 13"
    `);
  });

  it("fails a fair contract that lets the module do nothing", () => {
    expect(
      runContracts("job", [
        {
          file: "job.tla.ts",
          from: 'next(job.status) === "done" &&',
          to: '(next(job.status) === "done" || unchanged(job.status)) &&',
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
        job.tla.ts:12 finish can leave the state as it was where its contract lets it change, so fairness wouldn't make it progress
      blocked RunsOnce: it relies on finish
      blocked Starts: it relies on finish, RunsOnce
      blocked Finishes: it relies on finish, RunsOnce
      failed Completes
        job.tla.ts:20 Completes doesn't follow from the fair actions and the properties before it
      assumed: Numbers are integers, and no result passes 2^53
      assumed: Only this module's exported functions change its state
      assumed: Something keeps calling start while it can change the state
      assumed: Something keeps calling finish while it can change the state
      JS.tla ran start, finish through 6 states
      exit 12"
    `);
  });

  it("fails always for a formula that starts false", () => {
    expect(
      runContracts("job", [
        { file: "job.tla.ts", from: "eventually, ", to: "always, eventually, " },
        {
          file: "job.tla.ts",
          from: 'eventually(job.status === "done")',
          to: 'always(job.status === "done")',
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
        job.tla.ts:20 Completes doesn't follow from the fair actions and the properties before it
      assumed: Numbers are integers, and no result passes 2^53
      assumed: Only this module's exported functions change its state
      assumed: Something keeps calling start while it can change the state
      assumed: Something keeps calling finish while it can change the state
      JS.tla ran start, finish through 6 states
      exit 13"
    `);
  });

  it("fails a choose that allows another value", () => {
    expect(
      runContracts("counter", [
        { file: "counter.tla.ts", from: "import { ", to: "import { choose, Nat, " },
        {
          file: "counter.tla.ts",
          from: "() => next(counter.count) === 0",
          to: "() => next(counter.count) === choose(Nat, (value) => value <= 1)",
        },
      ]),
    ).toMatchInlineSnapshot(`
      "proved init
      proved increment
      failed reset
        counter.tla.ts:7 reset can break next(counter.count) === choose(Nat, (value) => value <= 1) when it returns
      blocked NonNegative: it relies on reset
      assumed: Numbers are integers, and no result passes 2^53
      assumed: Only this module's exported functions change its state
      JS.tla ran increment through 36 states
      JS.tla skipped reset, whose contracts it can't evaluate
      exit 12"
    `);
  });
});
