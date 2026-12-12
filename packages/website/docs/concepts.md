# Concepts

This page defines the terms the rest of the docs use: state, action, invariant, check, trace, state space, bounded types, deadlock, safety and liveness. One counter runs through every section.

## State and actions

A state is one assignment of values to the file's top-level `let` variables. An action is an exported function that changes state.

```ts
let count = 0;

export const increment = (by: 1 | 2) => {
  if (count >= 2) return;
  count += by;
};

export const small = () => count < 3;
```

This file has one state variable, `count`, and one action, `increment`. TLA-ts calls each action from every state it reaches. A call that returns without changing state isn't a step, so the early `return` says when `increment` can run.

## Bounded types

TLA-ts calls an action with every value of its parameters' types. `by: 1 | 2` has two values, so TLA-ts tries `increment(1)` and `increment(2)` from each state.

Each type has a fixed, finite set of values. A `boolean` has two. A `number` takes the integers from -3 to 3. That bound is what makes the search finite. [Types and bounds](/docs/types-and-bounds) has the full table.

## Invariants and traces

An invariant is an exported function with no parameters that returns a boolean. It must return `true` in every reachable state. `small` is the invariant here.

A trace is the sequence of states from the start to a violation. Run `npx tla counter.ts` on the file above:

```text
TLC2 Version 0.0.21 (rev: tla-ts)
Running breadth-first search Model-Checking with fp 22 and seed 4500370273289918043 with 1 worker on 12 cores with 4288MB heap and 64MB offheap memory [pid: 91363] (Darwin 25.6.0 arm64, Node.js 26.5.1 64bit, MSBDiskFPSet, DiskStateQueue).
Parsing file counter.ts
Starting... (2026-12-11 18:30:18)
Computing initial states...
Finished computing initial states: 1 distinct state generated at 2026-12-11 18:30:20.
Error: Invariant small is violated.
Error: The behavior up to this point is:
State 1: <Initial predicate>
count = 0

State 2: <increment(1) line 707, col 18 to line 707, col 63 of module ProgramCode>
count = 1

State 3: <increment(2) line 707, col 18 to line 707, col 63 of module ProgramCode>
count = 3

4 states generated, 4 distinct states found, 1 states left on queue.
The depth of the complete state graph search is 3.
Finished in 03s at (2026-12-11 18:30:20)
Trace exploration spec path: ./Program_TTrace_1797042616.tla
```

The guard lets `increment(2)` run when `count` is 1. The trace shows the two calls that reach `count = 3`. Change the guard to `if (count + by > 2) return;` and the run passes.

## State space

The state space is the set of states reachable from the start by any sequence of actions. The passing run reports it:

```text
4 states generated, 3 distinct states found, 0 states left on queue.
```

The three distinct states are `count = 0`, `count = 1` and `count = 2`. TLA-ts generated 4 states because two paths reach `count = 2`. It tested `small` in each distinct state.

## A state space you can see

The maze on the [home page](https://tla-ts.com) has two state variables, `x` and `y`. A state is the square the player stands on. An action is one move.

![The board, its state space and the path TLA-ts reports. Switch to the unit test to compare.](figure:maze-model)

The top layer is the board. The middle layer is the state space, with one dot for each square and one line for each move. The bottom layer is the trace. A unit test that presses up three times visits 4 states. TLA-ts visits 39 and reaches the heart in 10 moves.

Two orders of the same moves can end in the same state:

![Up then right and right then up end on the same square.](figure:move-graph)

TLA-ts explores that state once. That's why the maze run generates 106 states and finds 39 distinct ones.

The trace is the list of states on the way to the failure:

![The ten moves from the start to the heart. Drag the slider to step through them.](figure:maze-trace)

## Checks

A check is an exported function that returns something other than a boolean. TLA-ts calls it in every state. Pass `-strictThrows` and a state where the check throws fails the run with status 14. In the run for this page, the same throw didn't fail the run without that option.

## Deadlock

A deadlock is a state where no action can run. In the fixed counter, `count = 2` is a deadlock, because both calls to `increment` return early.

TLA-ts doesn't report deadlock for a TypeScript file by default. The fixed counter passes. Pass `-checkDeadlock` to make a deadlock fail the run:

```shell
npx tla counter.ts -checkDeadlock
```

```text
Error: Deadlock reached.
Error: The behavior up to this point is:
State 1: <Initial predicate>
count = 0

State 2: <increment(2) line 710, col 18 to line 710, col 63 of module ProgramCode>
count = 2
```

This block is an excerpt that starts at the first `Error:` line. The run exits with status 11.

## Safety and liveness

An invariant is a safety property. It says a bad state is never reached, and a finite trace is enough to show a violation.

A liveness property says something does happen. Add one to the fixed counter with the `@eventually` tag:

```ts
/** @eventually */
export const reachesTwo = () => count === 2;
```

The run fails with status 13. This excerpt starts at the first `Error:` line:

```text
Error: Temporal property reachesTwo was violated.

Error: The following behavior constitutes a counter-example:

State 1: <Initial predicate>
count = 0

State 2: <increment(1) line 727, col 18 to line 727, col 63 of module ProgramCode>
count = 1

State 3: Stuttering
```

`Stuttering` means the run stays in `count = 1` forever. Nothing in the file says `increment` must be called again. Fairness is that requirement. The `@fair` tag makes TLA-ts ignore runs that could call the action forever but never do:

```ts
/** @fair */
export const increment = (by: 1 | 2) => {
  if (count + by > 2) return;
  count += by;
};
```

With `@fair` on `increment`, the run passes with status 0.

## Next step

[State and actions](/docs/state-and-actions) covers what a top-level `let` can hold, including a `let` without a starting value.
