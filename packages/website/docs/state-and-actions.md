# State and actions

This page shows which parts of a TypeScript file TLA-ts treats as state and which as actions. It also shows how a guard limits when an action runs.

## The model

Save this as `bank.ts`:

```ts
let balances = { alice: 2, bob: 2 };

export const transfer = (from: "alice" | "bob", to: "alice" | "bob", amount: 1 | 2) => {
  if (balances[from] < amount) return;
  balances[from] -= amount;
  balances[to] += amount;
};

export const noOverdraft = () => balances.alice >= 0 && balances.bob >= 0;
```

The file has one state variable, one action and one invariant. The sections below take them in turn.

## A top-level let is state

A state is one assignment of values to every state variable. Each top-level `let` is a state variable. Here a state is one value of `balances`, such as `{ alice: 1, bob: 3 }`.

Only a top-level `let` is state. A `let` inside a function is a local variable.

A `let` with a value starts at that value. The model above has one initial state.

A `let` without a value starts at every value of its type. This declaration gives 9 initial states, one for each pair of balances:

```ts
let balances: { alice: 0 | 1 | 2; bob: 0 | 1 | 2 };
```

Use this form when the code must work from any starting point.

## An exported function that changes state is an action

An action is an exported function that changes state. `transfer` is an action because it assigns to `balances`. A function you don't export is a helper. TLA-ts runs it only when an exported function calls it.

TLA-ts calls every action from every state it reaches. Each call that changes the state is a step. The step leads to a new state, and TLA-ts calls every action again from there.

## Parameters take every value of their type

TLA-ts calls an action with every value of its parameters' types. `transfer` has three parameters with 2 values each. That is 8 argument lists per state.

You choose what the callers can do by choosing the types. `amount: 1 | 2` says a caller transfers 1 or 2. [Types and bounds](/docs/types-and-bounds) lists the values each type gets.

## A guard says when an action can run

A guard is an early return at the top of an action:

```ts
if (balances[from] < amount) return;
```

A call that returns without changing state isn't a step. So the guard says when `transfer` can run. From `{ alice: 0, bob: 4 }`, every transfer out of alice's account returns early and produces no new state.

## Run it

```shell
npx tla bank.ts
```

```text
TLC2 Version 0.0.21 (rev: tla-ts)
Running breadth-first search Model-Checking with fp 96 and seed 263027453800664499 with 1 worker on 12 cores with 4288MB heap and 64MB offheap memory [pid: 90245] (Darwin 25.6.0 arm64, Node.js 26.5.1 64bit, MSBDiskFPSet, DiskStateQueue).
Parsing file bank.ts
Starting... (2026-12-11 18:26:17)
Computing initial states...
Finished computing initial states: 1 distinct state generated at 2026-12-11 18:26:19.
Model checking completed. No error has been found.
  Estimates of the probability that TLC did not check all reachable states
  because two distinct states had the same fingerprint:
  calculated (optimistic):  val = 6.5E-18
29 states generated, 5 distinct states found, 0 states left on queue.
The depth of the complete state graph search is 2.
The average outdegree of the complete state graph is 1 (minimum is 0, the maximum 4 and the 95th percentile is 4).
Finished in 04s at (2026-12-11 18:26:19)
```

The run finds 5 distinct states. The two balances always add up to 4, so alice holds 0, 1, 2, 3 or 4.

## Remove the guard

Delete the `if (balances[from] < amount) return;` line and run the file again. The run fails:

```text
Error: Invariant noOverdraft is violated.
Error: The behavior up to this point is:
State 1: <Initial predicate>
balances = [alice |-> 2, bob |-> 2]

State 2: <transfer("bob","alice",1) line 699, col 31 to line 699, col 90 of module ProgramCode>
balances = [alice |-> 3, bob |-> 1]

State 3: <transfer("bob","alice",2) line 699, col 31 to line 699, col 90 of module ProgramCode>
balances = [alice |-> 5, bob |-> -1]

15 states generated, 6 distinct states found, 3 states left on queue.
The depth of the complete state graph search is 3.
Finished in 04s at (2026-12-11 18:26:43)
Trace exploration spec path: ./Program_TTrace_1797042398.tla
```

Without the guard, bob sends 1 and then 2 from a balance of 2. Each state names the call that produced it, with its arguments.

A parameter whose values come from a guard on the state, such as `if (!users.has(u)) return;` for `u: string`, is the exception. TLC can't list such values before the check starts, so the state names the call without its arguments, as in `<remove line 796, col 71 to line 796, col 130 of module ProgramCode>`.

## A state where no action runs

A deadlock is a state where every action returns early. TLA-ts doesn't report a deadlock for a TypeScript file by default. Pass `-checkDeadlock` to make one fail the run.

Next, read [Invariants](/docs/invariants) to see how `noOverdraft` is checked in each of those 5 states.
