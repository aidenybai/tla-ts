# Reading a failure

This page reads the output of a failing run on a TypeScript file from top to bottom. It covers which rule broke, the calls that led there, and the state after each call.

## A model that oversells

This model reserves stock for an order and ships it later:

```ts
let stock = 2;
let reserved = 0;

export const reserve = () => {
  if (stock === 0) return;
  reserved += 1;
};

export const ship = () => {
  if (reserved === 0) return;
  reserved -= 1;
  stock -= 1;
};

export const stockIsNotNegative = () => stock >= 0;
```

```shell
npx tla stock.ts
```

```text
TLC2 Version 0.0.21 (rev: tla-ts)
Running breadth-first search Model-Checking with fp 38 and seed -5576901889272417844 with 1 worker on 12 cores with 4288MB heap and 64MB offheap memory [pid: 94025] (Darwin 25.6.0 arm64, Node.js 26.5.1 64bit, MSBDiskFPSet, DiskStateQueue).
Parsing file stock.ts
Starting... (2026-12-11 18:44:27)
Computing initial states...
Finished computing initial states: 1 distinct state generated at 2026-12-11 18:44:29.
Error: Invariant stockIsNotNegative is violated.
Error: The behavior up to this point is:
State 1: <Initial predicate>
/\ stock = 2
/\ reserved = 0

State 2: <reserve line 744, col 12 to line 744, col 53 of module ProgramCode>
/\ stock = 2
/\ reserved = 1

State 3: <reserve line 744, col 12 to line 744, col 53 of module ProgramCode>
/\ stock = 2
/\ reserved = 2

State 4: <reserve line 744, col 12 to line 744, col 53 of module ProgramCode>
/\ stock = 2
/\ reserved = 3

State 5: <ship line 752, col 9 to line 752, col 50 of module ProgramCode>
/\ stock = 1
/\ reserved = 2

State 6: <ship line 752, col 9 to line 752, col 50 of module ProgramCode>
/\ stock = 0
/\ reserved = 1

State 7: <ship line 752, col 9 to line 752, col 50 of module ProgramCode>
/\ stock = -1
/\ reserved = 0

20 states generated, 16 distinct states found, 3 states left on queue.
The depth of the complete state graph search is 7.
Finished in 03s at (2026-12-11 18:44:29)
Trace exploration spec path: ./Program_TTrace_1797043465.tla
```

The command exits with status 12.

## The header

The lines before the first `Error:` describe the run. The output keeps the format of TLC, the TLA+ model checker that TLA-ts reimplements. The seed, the process id and the times differ on each run.

`Finished computing initial states: 1 distinct state` counts the starting states. A `let` without a value gives more than one.

## Which rule broke

The first `Error:` line names the exported function that failed. Its wording tells you the kind of rule:

| First error line                                  | Meaning                                                                                  |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `Invariant stockIsNotNegative is violated.`       | The invariant returned `false` in the last state                                         |
| `Action property neverDecreases is violated.`     | The `@always` function returned `false` for the last step                                |
| `Temporal property finishes was violated.`        | An `@eventually`, `@alwaysEventually`, `@eventuallyAlways` or `@leadsTo` property failed |
| `The first argument of Assert evaluated to FALSE` | A check threw. The next line is the error message                                        |
| `Deadlock reached.`                               | No action can run in the last state. Only with `-checkDeadlock`                          |

## The trace

A trace is the list of states from the start to the failure. Read it as a list of calls:

1. `State 1: <Initial predicate>` is the starting state.
2. Each later state starts with the action that produced it. `<reserve ...>` means a call to `reserve`.
3. The lines under it are the values of every state variable after that call.

An action with parameters shows its arguments, such as `<transfer("bob","alice",1) ...>`.

Here the trace is three calls to `reserve` and three calls to `ship`. The third `reserve` is the bug. It runs with `stock = 2` and `reserved = 2`, because the guard looks at `stock` and ignores what is already reserved.

The line and column after the action name point into `ProgramCode`. That is the TLA+ module TLA-ts generates, not your file. Use the action name and the arguments.

## How values print

State values print in TLA+ notation:

- An object such as `{ alice: 2, bob: 2 }` prints as `[alice |-> 2, bob |-> 2]`.
- An array such as `[1, 2]` prints as `<<1, 2>>`.
- `true` and `false` print as `TRUE` and `FALSE`.
- `null` prints as `Null`.
- A string such as `"up"` prints as `"up"`.

A model with more than one variable prints each on its own line after `/\`.

## Traces that don't end

A temporal property fails on a run that goes on forever, so its trace has one of two endings:

- `State 3: Stuttering` means the run stays in the previous state forever.
- `Back to state 1: <flap ...>` means that call returns to state 1, and the run loops.

[Temporal properties](/docs/temporal-properties) has a model for each.

## The footer

`20 states generated, 16 distinct states found, 3 states left on queue` counts the search up to the failure. States left on the queue mean the search stopped before it visited everything.

The last line names a file. A failing run writes `Program_TTrace_<number>.tla` and a `.bin` file with the same name into the current folder. You can delete them.

## Fix it and run again

Change the guard in `reserve` to count what is already reserved:

```ts
if (reserved >= stock) return;
```

The run passes with 6 distinct states and exits with status 0.

The [playground](https://tla-ts.com/playground) has a Statechart view that draws a model's states as a diagram. To find out why a passing run can still miss a bug, read [Limits](/docs/limits).
