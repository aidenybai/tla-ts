# Checking a TLA+ spec

Run `npx tla Spec.tla` to model check a TLA+ spec with TLC's configuration file, options and output. This page runs one spec to a pass, an invariant violation and a deadlock.

## Write a spec and its configuration

TLA-ts takes a module file and reads the configuration file with the same name from the same folder. The module is the spec. The configuration names what to check.

Save this module as `Counter.tla`:

```tla
---- MODULE Counter ----
EXTENDS Naturals

CONSTANT Limit

VARIABLE count

Init == count = 0

Increment == count' = (count + 1) % Limit

Next == Increment

Small == count < 3
====
```

Save this configuration as `Counter.cfg`:

```text
INIT Init
NEXT Next
CONSTANT Limit = 3
INVARIANT Small
```

`INIT` names the formula for the first states and `NEXT` names the formula for every step. `INVARIANT` names a formula that must hold in every state TLA-ts reaches. With `Limit = 3`, `count` goes 0, 1, 2 and back to 0.

## Run a check that passes

```shell
npx tla Counter.tla
```

```text
TLC2 Version 0.0.25 (rev: tla-ts)
Running breadth-first search Model-Checking with fp 46 and seed 8020112601701561422 with 1 worker on 4 cores with 2144MB heap and 64MB offheap memory [pid: 13177] (Linux 6.12.120+ x64, Node.js 26.15.1 64bit, MSBDiskFPSet, DiskStateQueue).
Parsing file Counter.tla
Parsing file Naturals.tla
Parsing file _TLCTrace.tla
Parsing file TLC.tla
Parsing file TLCExt.tla
Parsing file Sequences.tla
Parsing file FiniteSets.tla
Parsing file Integers.tla
Semantic processing of module Naturals
Semantic processing of module Sequences
Semantic processing of module FiniteSets
Semantic processing of module TLC
Semantic processing of module Integers
Semantic processing of module TLCExt
Semantic processing of module _TLCTrace
Semantic processing of module Counter
Linting of module TLCExt
Linting of module _TLCTrace
Linting of module Counter
Starting... (2026-12-24 04:55:39)
Computing initial states...
Finished computing initial states: 1 distinct state generated at 2026-12-24 04:55:39.
Model checking completed. No error has been found.
  Estimates of the probability that TLC did not check all reachable states
  because two distinct states had the same fingerprint:
  calculated (optimistic):  val = 1.6E-19
4 states generated, 3 distinct states found, 0 states left on queue.
The depth of the complete state graph search is 3.
The average outdegree of the complete state graph is 1 (minimum is 0, the maximum 1 and the 95th percentile is 1).
Finished in 00s at (2026-12-24 04:55:39)
```

The output uses TLC's format. `3 distinct states found` counts the states where `count` is 0, 1 or 2. The exit code is 0.

## Break the invariant

Copy the configuration to `Four.cfg` and change the constant to `Limit = 4`. Now `count` can reach 3, which `Small` forbids. Pass the other configuration with `-config`:

```shell
npx tla Counter.tla -config Four.cfg
```

These are the lines from `Starting...` on:

```text
Starting... (2026-12-24 04:55:39)
Computing initial states...
Finished computing initial states: 1 distinct state generated at 2026-12-24 04:55:39.
Error: Invariant Small is violated.
Error: The behavior up to this point is:
State 1: <Initial predicate>
count = 0

State 2: <Increment line 10, col 14 to line 10, col 41 of module Counter>
count = 1

State 3: <Increment line 10, col 14 to line 10, col 41 of module Counter>
count = 2

State 4: <Increment line 10, col 14 to line 10, col 41 of module Counter>
count = 3

4 states generated, 4 distinct states found, 0 states left on queue.
The depth of the complete state graph search is 4.
Finished in 00s at (2026-12-24 04:55:40)
Trace exploration spec path: ./Counter_TTrace_1798088139.tla
```

The numbered states are the trace. A trace is the list of steps from the first state to the state that breaks `Small`. The exit code is 12. The run also writes `Counter_TTrace_1797042406.tla` and a `.bin` file next to the spec. Pass `-noGenerateSpecTE` to skip both files.

## Find a deadlock

A deadlock is a state from which the next-state formula allows no step. TLA-ts reports one as an error unless you pass `-deadlock`. This module stops at `count = 2`:

```tla
---- MODULE Stop ----
EXTENDS Naturals

VARIABLE count

Init == count = 0

Next == count < 2 /\ count' = count + 1
====
```

With a `Stop.cfg` that holds `INIT Init` and `NEXT Next`, `npx tla Stop.tla` prints this after `Starting...`:

```text
Starting... (2026-12-24 04:55:40)
Computing initial states...
Finished computing initial states: 1 distinct state generated at 2026-12-24 04:55:40.
Error: Deadlock reached.
Error: The behavior up to this point is:
State 1: <Initial predicate>
count = 0

State 2: <Next line 8, col 9 to line 8, col 39 of module Stop>
count = 1

State 3: <Next line 8, col 9 to line 8, col 39 of module Stop>
count = 2

3 states generated, 3 distinct states found, 0 states left on queue.
The depth of the complete state graph search is 3.
Finished in 00s at (2026-12-24 04:55:40)
Trace exploration spec path: ./Stop_TTrace_1798088140.tla
```

The exit code is 11. `npx tla Stop.tla -deadlock` reports `Model checking completed. No error has been found.` and exits with 0.

## Run JavaScript in an operator

A spec can call JavaScript, so you can check a function from your program without rewriting it in TLA+. Put a file named `Cart.override.js` beside `Cart.tla`. Each function it exports replaces the operator of the same name.

```tla
---- MODULE Cart ----
EXTENDS Integers
VARIABLE cart

Step(state, event) == state

Init == cart = [items |-> 0, page |-> "list"]
Next == \E event \in {"add", "pay"} : cart' = Step(cart, event)

PaysForItems == cart.page = "checkout" => cart.items > 0
====
```

```js
export const Step = (state, event) => {
  if (event === "pay") return { ...state, page: "checkout" };
  return { ...state, items: Math.min(state.items + 1, 3) };
};
```

TLA-ts prints `Loading Step operator override from Cart.override.js.` and finds that a customer can pay for an empty cart. TLC doesn't read this file, so it runs the operator's own body.

A sequence arrives as an array, a set as a `Set` and a record as a plain object. A function returns the same kinds of value. Any other value stops the check, such as `undefined`, `1.5` or a promise.

The function must return the same result each time it gets the same arguments. TLA-ts checks the spec with one worker, because it can't send a function to a worker thread.

## Options you reach for first

Each option below ran against the specs on this page.

| Option              | Effect                                                                                               |
| ------------------- | ---------------------------------------------------------------------------------------------------- |
| `-config <file>`    | Reads this configuration file in place of `Spec.cfg`                                                 |
| `-deadlock`         | Doesn't check for deadlocks                                                                          |
| `-workers <count>`  | Sets the number of worker threads. The default is 1, and `auto` uses every core                      |
| `-continue`         | Keeps searching after an invariant violation                                                         |
| `-simulate`         | Generates random traces in place of the breadth-first search. `-simulate num=2` stops after 2 traces |
| `-depth <num>`      | Sets the length of each simulated trace. The default is 100                                          |
| `-seed <num>`       | Sets the seed for the random simulation                                                              |
| `-inv <expr>`       | Checks one more invariant, given as a TLA+ formula such as `'count < 2'`                             |
| `-invlevel <n>`     | Prints the first trace of length `n` that the search reaches                                         |
| `-dump <file>`      | Writes every reachable state to `<file>.dump`                                                        |
| `-noGenerateSpecTE` | Doesn't write the trace exploration spec after a violation                                           |

You can pass more than one spec, or a quoted glob such as `'S*.tla'`. TLA-ts then prints `Checking Counter.tla with Counter.cfg` before each one. The exit code is the first one that isn't 0.

The full list of options and exit codes is in the [CLI reference](/docs/cli).
