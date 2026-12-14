# Check your first file

You write a counter in TypeScript, run TLA-ts on it, and read the violation it reports. Then you fix the counter and run it again.

## Write the counter

Create `counter.ts` in an empty folder:

```ts
let count = 0;

export const increment = () => {
  count += 1;
};

export const small = () => count < 3;
```

The file has three parts:

- `let count = 0` is the state. Only a top-level `let` is state.
- `increment` is an action, which is an exported function that changes state.
- `small` is an invariant, which is an exported function with no parameters that returns a boolean. It must return `true` in every state.

The claim under test is that `count` stays below 3. Nothing in `increment` enforces that.

## Run it

```shell
npx tla counter.ts
```

The run fails:

```text
TLC2 Version 0.0.21 (rev: tla-ts)
Running breadth-first search Model-Checking with fp 66 and seed -7206539922056953659 with 1 worker on 12 cores with 4288MB heap and 64MB offheap memory [pid: 90074] (Darwin 25.6.0 arm64, Node.js 26.5.1 64bit, MSBDiskFPSet, DiskStateQueue).
Parsing file counter.ts
Starting... (2026-12-11 18:25:58)
Computing initial states...
Finished computing initial states: 1 distinct state generated at 2026-12-11 18:25:59.
Error: Invariant small is violated.
Error: The behavior up to this point is:
State 1: <Initial predicate>
count = 0

State 2: <increment line 693, col 14 to line 693, col 55 of module ProgramCode>
count = 1

State 3: <increment line 693, col 14 to line 693, col 55 of module ProgramCode>
count = 2

State 4: <increment line 693, col 14 to line 693, col 55 of module ProgramCode>
count = 3

4 states generated, 4 distinct states found, 0 states left on queue.
The depth of the complete state graph search is 4.
Finished in 03s at (2026-12-11 18:25:59)
Trace exploration spec path: ./Program_TTrace_1797042356.tla
```

The command exits with status 12. The seed, process id and times differ on your machine.

## Read the violation

Read the output from the first `Error:` line down:

1. `Invariant small is violated` names the exported function that returned `false`.
2. `State 1: <Initial predicate>` is the starting state, where `count = 0`.
3. Each later state names the action that produced it. Here that is `increment` three times.
4. `State 4` is the state where `small` returned `false`, with `count = 3`.

This list of states is a trace. It is the sequence of calls that breaks the invariant. The line and column after each action name point into `ProgramCode`, the TLA+ module that TLA-ts generated, not into `counter.ts`.

The last line names a file. A failing run writes `Program_TTrace_<number>.tla` and a matching `.bin` file into the folder. They hold the trace as a TLA+ specification. You can delete them.

[Reading a failure](/docs/reading-a-failure) covers every part of this output.

## Fix the counter

Guard the increment so it stops at 2:

```ts
let count = 0;

export const increment = () => {
  if (count >= 2) return;
  count += 1;
};

export const small = () => count < 3;
```

A call that returns without changing state isn't a step. The early `return` says when the action can run.

## Run it again

```shell
npx tla counter.ts
```

```text
TLC2 Version 0.0.21 (rev: tla-ts)
Running breadth-first search Model-Checking with fp 79 and seed 7281507867420898945 with 1 worker on 12 cores with 4288MB heap and 64MB offheap memory [pid: 90446] (Darwin 25.6.0 arm64, Node.js 26.5.1 64bit, MSBDiskFPSet, DiskStateQueue).
Parsing file counter.ts
Starting... (2026-12-11 18:26:43)
Computing initial states...
Finished computing initial states: 1 distinct state generated at 2026-12-11 18:26:44.
Model checking completed. No error has been found.
  Estimates of the probability that TLC did not check all reachable states
  because two distinct states had the same fingerprint:
  calculated (optimistic):  val = 0.0
3 states generated, 3 distinct states found, 0 states left on queue.
The depth of the complete state graph search is 3.
The average outdegree of the complete state graph is 1 (minimum is 0, the maximum 1 and the 95th percentile is 1).
Finished in 03s at (2026-12-11 18:26:44)
```

The command exits with status 0. `3 distinct states found` counts the states where `count` is 0, 1 and 2. `0 states left on queue` means the search visited every reachable state. `small` returned `true` in all three.

A passing run writes no trace files.

## Next step

The words state, action, invariant and trace each have a precise meaning. [Concepts](/docs/concepts) defines them with this same counter, and adds parameters, deadlock and liveness.
