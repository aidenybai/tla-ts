# Benchmarks

10 TLA+ models · Apple M5 Max · Benchmarked 2027-01-01

## Results

### Time with 1 worker

| Model          | Distinct states | TLA-ts |    TLC | sTLA+ | EveryState | Manyan |   tlx | warpspec |
| -------------- | --------------: | -----: | -----: | ----: | ---------: | -----: | ----: | -------: |
| Queue          |          44,044 |  0.127 |  0.334 | 0.035 |      0.044 |  0.046 | 0.059 |    0.030 |
| Philosophers   |         128,889 |  0.156 |  0.934 | 0.048 |      0.110 |  0.131 | 0.089 |    0.051 |
| Commit         |         282,251 |  0.202 |  3.645 | 0.054 |      0.226 |  0.507 | 0.172 |    0.094 |
| FastPaxos      |          25,617 |  0.705 | 20.424 | 0.116 |      0.871 |  0.846 | 0.974 |    1.269 |
| GameOfLife     |          65,536 |  0.399 |  5.389 | 0.038 |      0.438 |  1.670 | 0.120 |    0.051 |
| EWD840         |         172,286 |  1.492 | 27.190 | 0.326 |      5.385 |  1.566 | 1.061 |   65.591 |
| MCbtree        |         374,727 |  1.169 | 21.054 | 0.159 |      0.459 |  1.281 | 2.051 |   23.222 |
| MCBakery       |         655,200 |  1.083 |  5.085 | 0.094 |      0.695 |  1.000 | 0.305 |   14.819 |
| MCLamportMutex |         724,274 |  1.362 |  8.029 | 0.121 |      1.653 |  2.078 | 0.578 |    0.766 |
| PaxosCommit    |       1,321,761 |  6.815 | 88.812 | 0.334 |      7.413 |  8.357 | 1.538 |    0.622 |

### Time with 4 workers

| Model          | Distinct states | TLA-ts |    TLC | sTLA+ | EveryState | Manyan |   tlx | warpspec |
| -------------- | --------------: | -----: | -----: | ----: | ---------: | -----: | ----: | -------: |
| Queue          |          44,044 |  0.130 |  0.349 | 0.038 |      0.026 |  0.040 | 0.044 |    0.023 |
| Philosophers   |         128,889 |  0.164 |  0.620 | 0.051 |      0.068 |  0.080 | 0.054 |    0.035 |
| Commit         |         282,251 |  0.171 |  1.471 | 0.059 |      0.112 |  0.220 | 0.081 |    0.056 |
| FastPaxos      |          25,617 |  0.671 |  5.483 | 0.104 |      0.291 |  0.287 | 0.510 |    0.492 |
| GameOfLife     |          65,536 |  0.228 |  1.852 | 0.047 |      0.184 |  0.513 | 0.109 |    0.046 |
| EWD840         |         172,286 |  1.434 |  8.934 | 0.258 |      1.579 |  0.779 | 0.457 |   65.596 |
| MCbtree        |         374,727 |  0.751 |  6.099 | 0.099 |      0.202 |  0.632 | 0.667 |   17.585 |
| MCBakery       |         655,200 |  0.863 |  3.424 | 0.096 |      0.399 |  0.347 | 0.193 |   12.001 |
| MCLamportMutex |         724,274 |  0.552 |  2.868 | 0.094 |      0.609 |  0.691 | 0.185 |    0.254 |
| PaxosCommit    |       1,321,761 |  2.201 | 23.764 | 0.176 |      2.513 |  2.728 | 0.415 |    0.235 |

### Peak memory with 1 worker

| Model          | TLA-ts |   TLC | sTLA+ | EveryState | Manyan |   tlx | warpspec |
| -------------- | -----: | ----: | ----: | ---------: | -----: | ----: | -------: |
| Queue          |  115.8 | 199.3 |  23.8 |        8.0 |    7.9 |  43.4 |     15.2 |
| Philosophers   |  108.4 | 704.1 |  29.0 |       10.6 |    9.1 |  41.2 |     18.1 |
| Commit         |  119.1 | 1,241 |  45.6 |       28.8 |   20.0 |  50.7 |     22.1 |
| FastPaxos      |  129.1 | 1,449 | 117.9 |       15.6 |   42.8 |  51.5 |     15.6 |
| GameOfLife     |  112.2 | 1,464 |  31.2 |       34.7 |   58.2 |  57.3 |     37.0 |
| EWD840         |  255.9 | 1,521 | 138.4 |       52.9 |   99.9 | 119.6 |    384.7 |
| MCbtree        |  204.5 | 1,521 |  80.2 |       31.4 |   35.2 | 201.4 |    154.8 |
| MCBakery       |  154.0 | 1,514 |  56.7 |       54.0 |  274.2 | 109.1 |    240.5 |
| MCLamportMutex |  169.7 | 1,587 |  57.7 |       65.9 |  313.8 |  97.4 |     32.9 |
| PaxosCommit    |  241.5 | 1,719 | 238.4 |      308.7 |  231.8 | 126.5 |     49.5 |

### Peak memory with 4 workers

| Model          | TLA-ts |   TLC | sTLA+ | EveryState | Manyan |   tlx | warpspec |
| -------------- | -----: | ----: | ----: | ---------: | -----: | ----: | -------: |
| Queue          |  145.6 | 194.4 |  29.5 |       19.3 |   26.6 |  52.9 |     17.9 |
| Philosophers   |  154.0 | 698.7 |  33.6 |       21.7 |   18.3 |  47.5 |     20.0 |
| Commit         |  185.5 | 1,231 |  50.5 |       54.4 |   60.9 |  59.9 |     24.8 |
| FastPaxos      |  233.8 | 1,479 | 130.0 |       40.1 |   30.8 |  54.7 |     17.2 |
| GameOfLife     |  167.8 | 1,468 |  38.8 |      121.1 |   46.4 |  57.6 |     37.6 |
| EWD840         |  259.4 | 1,553 | 146.8 |       92.2 |  154.2 | 130.0 |    384.0 |
| MCbtree        |  424.7 | 1,598 |  87.5 |       58.3 |   74.0 | 206.8 |    163.7 |
| MCBakery       |  225.7 | 1,510 |  63.6 |      249.2 |  209.0 | 112.1 |    571.2 |
| MCLamportMutex |  267.1 | 1,585 |  62.6 |      172.7 |  137.7 | 111.1 |     35.3 |
| PaxosCommit    |  405.1 | 1,771 | 241.9 |      709.6 |  330.9 | 132.9 |     52.3 |

## Method

Each time is wall time including startup, and the median of 3 runs on a MacBook Pro with an 18-core Apple M5 Max, 64 GB of memory and macOS 26.7.5. Other programs used 3 cores or less on average during each run. No run reached the 90 s limit.

| Checker                                                | Version                        | Settings                                  |
| ------------------------------------------------------ | ------------------------------ | ----------------------------------------- |
| [TLA-ts](https://github.com/aidenybai/tla-ts)          | 0.0.33 at `78f48658a`          | `-fp 0 -seed 0`, Node v26.15.1, 6 GB heap |
| [TLC](https://github.com/tlaplus/tlaplus)              | 2026.12.27.014309 at `52a6ba2` | `-Xmx4g`, OpenJDK 21.0.11                 |
| [sTLA+](https://github.com/vjeux/stlaplus)             | 1.37.0                         | `-Xmx4g`                                  |
| [EveryState](https://github.com/mattzcarey/everystate) | 0.4.14 at `61f81d1`            |                                           |
| [Manyan](https://github.com/soasme/manyan)             | 0.37.1 at `3cd7aae5`           |                                           |
| [tlx](https://github.com/tlaplus-x/tlx)                | `8167b02`                      | `-tlc`                                    |
| [warpspec](https://github.com/praveenperera/warpspec)  | 0.5.0 at `0588179`             | `--cpu`                                   |
