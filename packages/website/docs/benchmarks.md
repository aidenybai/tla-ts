# Benchmarks

10 TLA+ models · Apple M5 Max · Benchmarked 2026-12-27

## Results

### Time with 1 worker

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

### Time with 4 workers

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

### Peak memory with 1 worker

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

### Peak memory with 4 workers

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

## Method

Each time is wall time including startup, and the median of 3 runs. A run over 90 s is a timeout, and the mean counts it as 90 s.

| Checker                                                | Version                        | Settings                                  |
| ------------------------------------------------------ | ------------------------------ | ----------------------------------------- |
| [TLA-ts](https://github.com/aidenybai/tla-ts)          | 0.0.33 at `78f48658a`          | `-fp 0 -seed 0`, Node v26.15.1, 6 GB heap |
| [TLC](https://github.com/tlaplus/tlaplus)              | 2026.12.27.014309 at `52a6ba2` | `-Xmx4g`, OpenJDK 21.0.11                 |
| [EveryState](https://github.com/mattzcarey/everystate) | 0.4.14 at `61f81d1`            |                                           |
| [Manyan](https://github.com/soasme/manyan)             | 0.37.1 at `3cd7aae5`           |                                           |
| [tlx](https://github.com/tlaplus-x/tlx)                | `8167b02`                      | `-tlc`                                    |
| [warpspec](https://github.com/praveenperera/warpspec)  | 0.5.0 at `0588179`             | `--cpu`                                   |
