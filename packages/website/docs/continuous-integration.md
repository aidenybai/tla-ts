# Run TLA-ts in continuous integration

The `tla` command exits with a nonzero status when a run fails, which fails a continuous integration (CI) job. This page lists the exit statuses, checks several files in one command, and gives a minimal GitHub Actions job.

## Exit statuses

A run that finds no violation exits with status 0. Every failure has its own status. These are the ones measured for these docs:

| Status | Meaning                                                                     |
| ------ | --------------------------------------------------------------------------- |
| 0      | The run finished and found no violation                                     |
| 1      | The command line was wrong, such as an unknown option or no input file      |
| 10     | A function threw an engine error in a file without state                    |
| 11     | A deadlock, reported only with `-checkDeadlock` for a TypeScript file       |
| 12     | An invariant returned `false`                                               |
| 13     | A temporal property was violated                                            |
| 14     | An action or check threw an engine error, or any value with `-strictThrows` |
| 75     | TLA-ts could call none of the file's exports, or stopped before the end     |
| 255    | Another error, such as a file that TLA-ts can't read                        |

You can see a status in a shell with `$?`. Take the two counters from [Check your first file](/docs/quickstart). `counter.ts` has the guard and `broken.ts` doesn't:

```shell
npx tla models/counter.ts
echo $?
```

```text
0
```

```shell
npx tla models/broken.ts
echo $?
```

```text
12
```

[Command line](/docs/cli) has the full list of statuses.

## Check several files in one command

Pass more than one file, or a quoted glob. TLA-ts expands the glob itself and checks each file in turn:

```shell
npx tla "models/*.ts"
```

The output has one section per file. Each section starts with a `Checking` line:

```text
Checking broken.ts
TLC2 Version 0.0.25 (rev: tla-ts)
Running breadth-first search Model-Checking with fp 22 and seed 995147984226833060 with 1 worker on 4 cores with 2240MB heap and 64MB offheap memory [pid: 12929] (Linux 6.12.120+ x64, Node.js 26.15.1 64bit, MSBDiskFPSet, DiskStateQueue).
Parsing file broken.ts
Starting... (2026-12-24 04:54:48)
Computing initial states...
Finished computing initial states: 1 distinct state generated at 2026-12-24 04:54:48.
Error: Invariant small is violated.
Error: The behavior up to this point is:
State 1: <Initial predicate>
count = 0

State 2: <increment line 841, col 14 to line 841, col 55 of module ProgramCode>
count = 1

State 3: <increment line 841, col 14 to line 841, col 55 of module ProgramCode>
count = 2

State 4: <increment line 841, col 14 to line 841, col 55 of module ProgramCode>
count = 3

4 states generated, 4 distinct states found, 0 states left on queue.
The depth of the complete state graph search is 4.
Finished in 00s at (2026-12-24 04:54:48)

Checking counter.ts
TLC2 Version 0.0.25 (rev: tla-ts)
Running breadth-first search Model-Checking with fp 75 and seed -4279864148194693100 with 1 worker on 4 cores with 2240MB heap and 64MB offheap memory [pid: 12929] (Linux 6.12.120+ x64, Node.js 26.15.1 64bit, MSBDiskFPSet, DiskStateQueue).
Parsing file counter.ts
Starting... (2026-12-24 04:54:48)
Computing initial states...
Finished computing initial states: 1 distinct state generated at 2026-12-24 04:54:49.
Model checking completed. No error has been found.
  Estimates of the probability that TLC did not check all reachable states
  because two distinct states had the same fingerprint:
  calculated (optimistic):  val = 0.0
3 states generated, 3 distinct states found, 0 states left on queue.
The depth of the complete state graph search is 3.
The average outdegree of the complete state graph is 1 (minimum is 0, the maximum 1 and the 95th percentile is 1).
Finished in 00s at (2026-12-24 04:54:49)
```

A failing file doesn't stop the command. `counter.ts` is still checked after `broken.ts` fails. The command exits with the status of the first file that failed, here 12.

## A GitHub Actions job

This job assumes `tla` is in your `package.json`, which `npm install tla` does, and that your models are in `models/`:

```text
name: verify
on: [push, pull_request]

jobs:
  tla:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 26
      - run: npm ci
      - run: npx tla "models/*.ts" -github
```

The last step is the command from the section above with `-github`. Its nonzero status fails the job, and the trace is in the job log. The command and its statuses on this page were run on Linux with Node 26.15.1.

`-github` adds a line for each failure, which GitHub shows as an annotation on the file:

```text
::error file=counter.ts,title=tla-ts::tla-ts stops with exit status 12. The job log has its output.
```

Add `-checkDeadlock` to the last step if a state where no action can run is a bug in your models. Add `-strictThrows` if your files export checks that throw.

If the job also checks TLA+ specs, pass `-noGenerateSpecTE`. Without it, a spec that fails writes its trace to two `_TTrace_` files next to the spec. A TypeScript file doesn't.

## Compare a pull request with its base

The repository is also a GitHub Action. It checks your files on the pull request's base and on its head. Then it comments with the failures that are new, still there or fixed:

```text
on: pull_request
permissions:
  contents: read
  pull-requests: write

jobs:
  tla:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
      - uses: aidenybai/tla-ts@main
        with:
          specs: src/format.ts src/cart.ts
```

`specs` takes files and globs, separated by spaces. The job fails if the head fails. A pull request from a fork gets no comment, because its token can't write one. The same text goes to the job summary.

## Keep runs short

TLA-ts visits every reachable state, so a run takes longer as the state space grows. The two counters above have 3 and 4 distinct states. If a model's run doesn't finish, shrink its types before you add it to the job. [Types and bounds](/docs/types-and-bounds) lists the values each type takes.

## Next step

Decide which files the job checks. [Separate models](/docs/separate-models) explains the `[name].tla.ts` naming for a model that's separate from your code.
