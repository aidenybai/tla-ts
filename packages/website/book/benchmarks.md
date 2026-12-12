# Benchmarks

The README times TLA-ts against TLC on 7 named specs and 542 conformance models. This page repeats both tables, says what they measure and shows how to rerun them.

## One worker

This table is wall time on one worker, including JVM and Node startup. Both checkers report the same state counts on every model.

| Spec                                                                                                         | Distinct states |     TLC |  TLA-ts | Speedup |
| ------------------------------------------------------------------------------------------------------------ | --------------: | ------: | ------: | ------: |
| [Two-phase commit](https://github.com/aidenybai/tla-ts/tree/main/packages/tla-ts/benchmarks/commit)          |         282,251 |  4.32 s |  2.01 s |    2.2× |
| [Dining philosophers](https://github.com/aidenybai/tla-ts/tree/main/packages/tla-ts/benchmarks/philosophers) |         128,889 |  1.06 s |  0.71 s |    1.5× |
| [Bounded queue](https://github.com/aidenybai/tla-ts/tree/main/packages/tla-ts/benchmarks/queue)              |          44,044 |  0.37 s |  0.17 s |    2.2× |
| 542 conformance models                                                                                       |                 | 986.6 s | 403.3 s |    2.4× |

## Eight workers

This table is wall time on 8 workers, also including startup. Each time is the median of 3 runs on an Apple M4 Pro.

| Spec                                                                                                                  | Distinct states |     TLC | TLA-ts | Speedup |
| --------------------------------------------------------------------------------------------------------------------- | --------------: | ------: | -----: | ------: |
| [Raft with reconfiguration](https://github.com/will62794/tla-web/blob/8193eb0/specs/RaftWithReconfigSingleServer.tla) |         298,493 | 10.50 s | 8.96 s |    1.2× |
| [Sailfish](https://github.com/tlaplus/Examples/tree/0cab2b3/specifications/dag-consensus)                             |         109,604 |  4.34 s | 4.07 s |    1.1× |
| [Fast Paxos](https://github.com/tlaplus/Examples/tree/0cab2b3/specifications/SimplifiedFastPaxos)                     |          25,617 |  3.91 s | 2.57 s |    1.5× |
| [Buffered random access file](https://github.com/tlaplus/Examples/tree/0cab2b3/specifications/braf)                   |           3,316 |  4.70 s | 3.61 s |    1.3× |

## What the numbers measure

Each number is the time from starting the command to its exit. Four facts define the measurement:

- The time is wall time, not CPU time.
- It includes startup: the JVM for TLC and Node for TLA-ts.
- Each time is the median of 3 runs.
- The machine is an Apple M4 Pro.

The first table uses one worker, which is the default of `-workers` in both tools. The second table uses 8 workers.

The state counts are part of the result. A distinct state is one the search hasn't seen before. Equal counts mean both checkers found the same number of states, so the times compare the same search.

You can see the same count on a small spec. The counter in [Checking a TLA+ spec](/book/checking-tla) ends with this line:

```text
4 states generated, 3 distinct states found, 0 states left on queue.
```

## Rerun the benchmarks

Clone the repository and install it as [Contributing](/book/contributing) describes. Set `TLA2TOOLS_JAR` to the path of TLC's `tla2tools.jar`, then run one of these commands:

```shell
pnpm --filter tla bench
pnpm --filter tla bench:corpus
```

Both commands build the package first. The three specs of the first table are in `packages/tla-ts/benchmarks`, each as a `.tla` file with its `.cfg`.

To time a spec of your own, run `npx tla Spec.tla`. The `Finished in` line at the end of the output gives the time in whole seconds.
