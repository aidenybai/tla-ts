# Run TLA-ts in continuous integration

The `tla` command exits with a nonzero status when a run fails, which fails a continuous integration (CI) job. This page lists the exit statuses, checks several files in one command, and gives a minimal GitHub Actions job.

## Exit statuses

A run that finds no violation exits with status 0. Every failure has its own status. These are the ones measured for these docs:

| Status | Meaning                                                                     |
| ------ | --------------------------------------------------------------------------- |
| 0      | The run finished and found no violation                                     |
| 1      | The command line was wrong, such as an unknown option or no input file      |
| 11     | A deadlock, reported only with `-checkDeadlock` for a TypeScript file       |
| 12     | An invariant returned `false`                                               |
| 13     | A temporal property was violated                                            |
| 14     | An action or check threw an engine error, or any value with `-strictThrows` |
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
npx tla "models/*.ts" -noGenerateSpecTE
```

The output has one section per file. Each section starts with a `Checking` line:

```text
Checking broken.ts
TLC2 Version 0.0.21 (rev: tla-ts)
Running breadth-first search Model-Checking with fp 46 and seed -1327139430799522030 with 1 worker on 12 cores with 4288MB heap and 64MB offheap memory [pid: 92998] (Darwin 25.6.0 arm64, Node.js 26.5.1 64bit, MSBDiskFPSet, DiskStateQueue).
Parsing file broken.ts
Starting... (2026-12-11 18:37:54)
Computing initial states...
Finished computing initial states: 1 distinct state generated at 2026-12-11 18:37:55.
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
Finished in 03s at (2026-12-11 18:37:55)

Checking counter.ts
TLC2 Version 0.0.21 (rev: tla-ts)
Running breadth-first search Model-Checking with fp 115 and seed -5624754535908070566 with 1 worker on 12 cores with 4288MB heap and 64MB offheap memory [pid: 92998] (Darwin 25.6.0 arm64, Node.js 26.5.1 64bit, MSBDiskFPSet, DiskStateQueue).
Parsing file counter.ts
Starting... (2026-12-11 18:37:58)
Computing initial states...
Finished computing initial states: 1 distinct state generated at 2026-12-11 18:37:58.
Model checking completed. No error has been found.
  Estimates of the probability that TLC did not check all reachable states
  because two distinct states had the same fingerprint:
  calculated (optimistic):  val = 0.0
3 states generated, 3 distinct states found, 0 states left on queue.
The depth of the complete state graph search is 3.
The average outdegree of the complete state graph is 1 (minimum is 0, the maximum 1 and the 95th percentile is 1).
Finished in 01s at (2026-12-11 18:37:58)
```

A failing file doesn't stop the command. `counter.ts` is still checked after `broken.ts` fails. The command exits with the status of the first file that failed, here 12.

## Keep trace files out of the workspace

A failing run writes `Program_TTrace_<number>.tla` and a `.bin` file next to the file it checked. In CI the printed trace is enough. Pass `-noGenerateSpecTE` and the run writes neither file. The exit status stays the same.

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
      - run: npx tla "models/*.ts" -noGenerateSpecTE
```

The last step is the command from the section above. Its nonzero status fails the job, and the trace is in the job log. The command and its statuses on this page were run on macOS with Node 26.5.1.

Add `-checkDeadlock` to the last step if a state where no action can run is a bug in your models. Add `-strictThrows` if your files export checks that throw.

## Keep runs short

TLA-ts visits every reachable state, so a run takes longer as the state space grows. The two counters above have 3 and 4 distinct states. If a model's run doesn't finish, shrink its types before you add it to the job. [Types and bounds](/docs/types-and-bounds) lists the values each type takes.

## Next step

Decide which files the job checks. [Separate models](/docs/separate-models) explains the `[name].tla.ts` naming for a model that's separate from your code.
