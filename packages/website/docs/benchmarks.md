# Benchmarks

I timed TLA-ts against five other TLA+ model checkers on 10 models. It beats TLC on all of them, and tlx and warpspec beat it on most.

## Where TLA-ts wins and loses

I ran every checker on the same Apple M5 Max on December 27, 2026. These are the wins:

- TLA-ts is faster than TLC on all 10 models, from 3.3× on Queue to 29.8× on FastPaxos with 1 worker.
- With 1 worker, it beats EveryState on 6 of 10 models. It has the fastest time of all six checkers on FastPaxos.
- On PaxosCommit, the largest model here, 4 workers make it 3.21× faster than 1 worker.

These are the gaps:

- With 1 worker, tlx is faster than TLA-ts on 8 models and warpspec is faster on 6. With 4 workers, tlx is faster on all 10.
- With 4 workers, TLA-ts beats EveryState on only 3 models, and it isn't the fastest checker on any model.
- 4 workers don't help the small models. Queue takes the same time and Philosophers takes slightly longer.
- TLA-ts needs more memory on small models. Queue peaks at 121.1 MB with 1 worker, and EveryState and Manyan each peak at 7.9 MB.

If raw speed is all you need, try tlx or warpspec first.

## Time to check each model

Each time is wall time in seconds for the full process, including startup. It's the median of 3 runs. A run that took more than 90 s counts as a timeout. Every run that finished found the same number of distinct states.

Two checkers timed out: TLC on PaxosCommit with 1 worker, and warpspec on EWD840 with both worker counts.

### 1 worker

| Model          | Distinct states | TLA-ts |     TLC | EveryState | Manyan |   tlx | warpspec |
| -------------- | --------------: | -----: | ------: | ---------: | -----: | ----: | -------: |
| Queue          |          44,044 |  0.142 |   0.466 |      0.031 |  0.032 | 0.039 |    0.017 |
| Philosophers   |         128,889 |  0.184 |   1.377 |      0.113 |  0.144 | 0.077 |    0.035 |
| Commit         |         282,251 |  0.251 |   5.460 |      0.287 |  0.715 | 0.204 |    0.087 |
| FastPaxos      |          25,617 |  1.006 |  29.950 |      1.230 |  1.196 | 1.379 |    1.854 |
| GameOfLife     |          65,536 |  0.557 |   8.498 |      0.604 |  2.446 | 0.123 |    0.035 |
| EWD840         |         172,286 |  2.087 |  38.581 |      7.904 |  2.241 | 1.451 |  Timeout |
| MCbtree        |         374,727 |  1.673 |  32.085 |      0.625 |  1.836 | 2.921 |   33.810 |
| MCBakery       |         655,200 |  1.685 |   7.241 |      1.054 |  1.384 | 0.386 |   20.563 |
| MCLamportMutex |         724,274 |  1.842 |  11.367 |      2.399 |  2.975 | 0.760 |    1.093 |
| PaxosCommit    |       1,321,761 | 10.232 | Timeout |     10.534 | 12.387 | 2.202 |    0.869 |

### 4 workers

| Model          | Distinct states | TLA-ts |    TLC | EveryState | Manyan |   tlx | warpspec |
| -------------- | --------------: | -----: | -----: | ---------: | -----: | ----: | -------: |
| Queue          |          44,044 |  0.142 |  0.461 |      0.018 |  0.021 | 0.028 |    0.013 |
| Philosophers   |         128,889 |  0.192 |  0.868 |      0.056 |  0.066 | 0.039 |    0.021 |
| Commit         |         282,251 |  0.209 |  2.135 |      0.130 |  0.292 | 0.075 |    0.044 |
| FastPaxos      |          25,617 |  0.952 |  7.917 |      0.382 |  0.372 | 0.706 |    0.687 |
| GameOfLife     |          65,536 |  0.291 |  2.653 |      0.215 |  0.784 | 0.106 |    0.030 |
| EWD840         |         172,286 |  2.066 | 12.343 |      2.267 |  1.143 | 0.600 |  Timeout |
| MCbtree        |         374,727 |  1.152 |  9.475 |      0.249 |  0.894 | 0.946 |   25.756 |
| MCBakery       |         655,200 |  1.210 |  4.875 |      0.556 |  0.466 | 0.239 |   16.492 |
| MCLamportMutex |         724,274 |  0.800 |  3.995 |      0.827 |  0.991 | 0.218 |    0.324 |
| PaxosCommit    |       1,321,761 |  3.187 | 34.531 |      3.529 |  3.922 | 0.566 |    0.297 |

## Speedup from 4 workers

This is the time with 1 worker divided by the time with 4 workers. A perfect result is 4×, and 1× means the extra workers didn't help. TLA-ts gains the most on the two models with the most states. It gains almost nothing on Queue, Philosophers, FastPaxos and EWD840.

## Peak memory

This is the peak resident set size (RSS) of each run in MB. TLA-ts uses less memory than TLC on every model where TLC finished. EveryState uses less than TLA-ts on 9 of 10 models with 1 worker.

### 1 worker

| Model          | TLA-ts |     TLC | EveryState | Manyan |   tlx | warpspec |
| -------------- | -----: | ------: | ---------: | -----: | ----: | -------: |
| Queue          |  121.1 |   205.4 |        7.9 |    7.9 |  43.4 |     36.1 |
| Philosophers   |  111.5 |   708.9 |       10.6 |    9.0 |  41.5 |     40.8 |
| Commit         |  119.6 | 1,247.1 |       28.8 |   19.9 |  51.0 |     46.6 |
| FastPaxos      |  129.3 | 1,459.8 |       15.6 |   42.8 |  52.2 |    148.0 |
| GameOfLife     |  115.4 | 1,474.6 |       34.7 |   45.4 |  58.8 |    127.3 |
| EWD840         |  258.3 | 1,539.9 |       52.9 |   98.9 | 124.7 |  Timeout |
| MCbtree        |  206.8 | 1,534.1 |       31.4 |   35.2 | 207.9 |    372.3 |
| MCBakery       |  154.9 | 1,550.5 |       54.0 |  274.2 | 111.1 |    190.9 |
| MCLamportMutex |  169.4 | 1,590.9 |       65.9 |  313.4 |  98.1 |    217.0 |
| PaxosCommit    |  242.5 | Timeout |      311.7 |  231.8 | 156.6 |    128.1 |

### 4 workers

| Model          | TLA-ts |     TLC | EveryState | Manyan |   tlx | warpspec |
| -------------- | -----: | ------: | ---------: | -----: | ----: | -------: |
| Queue          |  153.8 |   212.9 |       19.3 |   26.6 |  52.8 |     17.8 |
| Philosophers   |  155.9 |   704.9 |       21.7 |   18.3 |  47.7 |     19.4 |
| Commit         |  189.7 | 1,240.0 |       54.7 |   60.9 |  59.2 |     23.6 |
| FastPaxos      |  228.2 | 1,499.0 |       41.1 |   30.7 |  55.2 |     16.5 |
| GameOfLife     |  169.6 | 1,471.0 |      124.5 |   46.3 |  59.5 |     34.9 |
| EWD840         |  260.5 | 1,593.5 |       90.1 |  154.0 | 137.8 |  Timeout |
| MCbtree        |  423.9 | 1,595.0 |       57.2 |   74.0 | 210.1 |    159.6 |
| MCBakery       |  228.6 | 1,550.4 |      249.4 |  209.1 | 114.0 |    565.5 |
| MCLamportMutex |  275.4 | 1,607.1 |      176.8 |  137.6 | 111.4 |     34.3 |
| PaxosCommit    |  412.2 | 1,864.2 |      708.7 |  330.9 | 134.1 |     51.3 |

## How I ran the checkers

These are the versions and settings:

| Checker                                                | Version                        | Settings                                  |
| ------------------------------------------------------ | ------------------------------ | ----------------------------------------- |
| [TLA-ts](https://github.com/aidenybai/tla-ts)          | 0.0.33 at `78f48658a`          | `-fp 0 -seed 0`, Node v26.15.1, 6 GB heap |
| [TLC](https://github.com/tlaplus/tlaplus)              | 2026.12.27.014309 at `52a6ba2` | `-Xmx4g`, OpenJDK 21.0.11                 |
| [EveryState](https://github.com/mattzcarey/everystate) | 0.4.14 at `61f81d1`            |                                           |
| [Manyan](https://github.com/soasme/manyan)             | 0.37.1 at `3cd7aae5`           |                                           |
| [tlx](https://github.com/tlaplus-x/tlx)                | `8167b02`                      | `-tlc`                                    |
| [warpspec](https://github.com/praveenperera/warpspec)  | 0.5.0 at `0588179`             | `--cpu`                                   |

The machine is an Apple M5 Max with 18 cores and 64 GB of memory, on macOS arm64 (Darwin 25.3.0). The runs took place from 6:54 PM to 7:29 PM PT. The machine wasn't idle: the load average was 4.81 at the start and 5.14 at the end. Treat small differences as ties.

Three models come from the TLA-ts repository: [Queue](https://github.com/aidenybai/tla-ts/tree/main/packages/tla-ts/benchmarks/queue), [Philosophers](https://github.com/aidenybai/tla-ts/tree/main/packages/tla-ts/benchmarks/philosophers) and [Commit](https://github.com/aidenybai/tla-ts/tree/main/packages/tla-ts/benchmarks/commit). The other seven come from `tlaplus/Examples` at commit `59fd4c8`:

- [FastPaxos](https://github.com/tlaplus/Examples/tree/59fd4c8/specifications/SimplifiedFastPaxos)
- [GameOfLife](https://github.com/tlaplus/Examples/tree/59fd4c8/specifications/GameOfLife)
- [EWD840](https://github.com/tlaplus/Examples/tree/59fd4c8/specifications/ewd840) with `N = 7`, which also checks liveness and `TDSpec`
- [MCbtree](https://github.com/tlaplus/Examples/tree/59fd4c8/specifications/btree)
- [MCBakery](https://github.com/tlaplus/Examples/tree/59fd4c8/specifications/Bakery-Boulangerie)
- [MCLamportMutex](https://github.com/tlaplus/Examples/tree/59fd4c8/specifications/lamport_mutex)
- [PaxosCommit](https://github.com/tlaplus/Examples/tree/59fd4c8/specifications/transaction_commit)

MCbtree needs two more modules: `Relation.tla` from [CommunityModules](https://github.com/tlaplus/CommunityModules), and `TLAPS.tla`. TLA-ts ignores the `TLA_LIBRARY` environment variable, so I passed their location with `-DTLA-Library`. MCbtree passes with that option.

## Earlier runs against TLC

These are older runs on an Apple M4 Pro, with an earlier version of TLA-ts. Don't compare them with the times above. They cover only TLC, but they include 542 conformance models. Each time is wall time including startup, and the median of 3 runs. Both checkers report the same state counts on every model.

### One worker

| Spec                                                                                                         | Distinct states |     TLC |  TLA-ts | Speedup |
| ------------------------------------------------------------------------------------------------------------ | --------------: | ------: | ------: | ------: |
| [Two-phase commit](https://github.com/aidenybai/tla-ts/tree/main/packages/tla-ts/benchmarks/commit)          |         282,251 |  4.32 s |  2.01 s |    2.2× |
| [Dining philosophers](https://github.com/aidenybai/tla-ts/tree/main/packages/tla-ts/benchmarks/philosophers) |         128,889 |  1.06 s |  0.71 s |    1.5× |
| [Bounded queue](https://github.com/aidenybai/tla-ts/tree/main/packages/tla-ts/benchmarks/queue)              |          44,044 |  0.37 s |  0.17 s |    2.2× |
| 542 conformance models                                                                                       |                 | 986.6 s | 403.3 s |    2.4× |

### Eight workers

| Spec                                                                                                                  | Distinct states |     TLC | TLA-ts | Speedup |
| --------------------------------------------------------------------------------------------------------------------- | --------------: | ------: | -----: | ------: |
| [Raft with reconfiguration](https://github.com/will62794/tla-web/blob/8193eb0/specs/RaftWithReconfigSingleServer.tla) |         298,493 | 10.50 s | 8.96 s |    1.2× |
| [Sailfish](https://github.com/tlaplus/Examples/tree/0cab2b3/specifications/dag-consensus)                             |         109,604 |  4.34 s | 4.07 s |    1.1× |
| [Fast Paxos](https://github.com/tlaplus/Examples/tree/0cab2b3/specifications/SimplifiedFastPaxos)                     |          25,617 |  3.91 s | 2.57 s |    1.5× |
| [Buffered random access file](https://github.com/tlaplus/Examples/tree/0cab2b3/specifications/braf)                   |           3,316 |  4.70 s | 3.61 s |    1.3× |

## Rerun the benchmarks

These commands time TLA-ts against TLC. They don't run the other four checkers.

Clone the repository and install it as [Contributing](/docs/contributing) describes. Set `TLA2TOOLS_JAR` to the path of TLC's `tla2tools.jar`, then run one of these commands:

```shell
pnpm --filter tla bench
pnpm --filter tla bench:corpus
```

Both commands build the package first. Queue, Philosophers and Commit are in `packages/tla-ts/benchmarks`, each as a `.tla` file with its `.cfg`.

To time a spec of your own, run `npx tla Spec.tla`. The `Finished in` line at the end of the output gives the time in whole seconds.
