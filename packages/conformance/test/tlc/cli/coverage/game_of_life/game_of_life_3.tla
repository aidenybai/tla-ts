(*---
description: -coverage counts GameOfLife with a grid of side 3. The spec uses a RECURSIVE sum, LET, CHOOSE, products and a set of functions.
source: tlaplus/Examples specifications/GameOfLife/GameOfLife.tla
outcome: success
config: |
  CONSTANT N = 3
  INVARIANT TypeOK
  SPECIFICATION Spec
args:
  - -coverage
  - "9999"
includes:
  - GameOfLife.tla
---*)
---- MODULE game_of_life_3 ----
EXTENDS GameOfLife
====

(*--- recorded
all:
  exit: 0
  transcript: |-
    2269:0 Computed 2 initial states...
    2269:0 Computed 4 initial states...
    2269:0 Computed 8 initial states...
    2269:0 Computed 16 initial states...
    2269:0 Computed 32 initial states...
    2269:0 Computed 64 initial states...
    2269:0 Computed 128 initial states...
    2269:0 Computed 256 initial states...
    2190:0 Finished computing initial states: 512 distinct states generated at <date>.
    2193:0 Model checking completed. No error has been found.
      Estimates of the probability that TLC did not check all reachable states
      because two distinct states had the same fingerprint:
      calculated (optimistic):  val = 1.4E-14
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <grid line 5, col 10 to line 5, col 13 of module GameOfLife>: 0
    2773:0 <Init line 30, col 1 to line 30, col 4 of module GameOfLife>: 512:512
    2221:0   line 30, col 9 to line 30, col 33 of module GameOfLife: 512
    2775:0   |line 30, col 18 to line 30, col 33 of module GameOfLife: 1:4608
    2221:0   ||line 30, col 19 to line 30, col 21 of module GameOfLife: 1
    2221:0   ||line 30, col 26 to line 30, col 32 of module GameOfLife: 1
    2772:0 <Next line 31, col 1 to line 31, col 4 of module GameOfLife>: 0:512
    2221:0   line 31, col 9 to line 34, col 43 of module GameOfLife: 512
    2775:0   |line 31, col 17 to line 34, col 43 of module GameOfLife: 512:4608
    2221:0   ||line 31, col 32 to line 34, col 42 of module GameOfLife: 4608
    2221:0   |||line 31, col 35 to line 32, col 63 of module GameOfLife: 4608
    2221:0   ||||line 31, col 40 to line 31, col 69 of module GameOfLife: 4608
    2221:0   |||||line 31, col 40 to line 31, col 46 of module GameOfLife: 4608
    2221:0   |||||line 31, col 51 to line 31, col 69 of module GameOfLife: 2304
    2221:0   ||||||line 31, col 51 to line 31, col 58 of module GameOfLife: 2304
    2775:0   |||||||line 27, col 27 to line 27, col 70 of module GameOfLife: 2304:18432
    2221:0   ||||||||line 27, col 28 to line 27, col 49 of module GameOfLife: 18432
    2221:0   ||||||||line 27, col 66 to line 27, col 69 of module GameOfLife: 2304
    2775:0   |||||||line 25, col 25 to line 26, col 58 of module GameOfLife: 2304:59904
    2221:0   ||||||||line 26, col 45 to line 26, col 57 of module GameOfLife: 20736
    2775:0   ||||||||line 25, col 32 to line 26, col 41 of module GameOfLife: 2304:41472
    2775:0   |||||||||line 25, col 32 to line 25, col 41 of module GameOfLife: 2304:9216
    2221:0   ||||||||||line 25, col 33 to line 25, col 34 of module GameOfLife: 2304
    2775:0   |||||||||line 26, col 32 to line 26, col 41 of module GameOfLife: 2304:29952
    2221:0   ||||||||||line 26, col 33 to line 26, col 34 of module GameOfLife: 2304
    2221:0   |||||||line 28, col 16 to line 28, col 30 of module GameOfLife: 2304
    2221:0   ||||||||line 12, col 14 to line 14, col 54 of module GameOfLife: 20736
    2221:0   |||||||||line 12, col 17 to line 12, col 22 of module GameOfLife: 20736
    2221:0   |||||||||line 13, col 38 to line 13, col 58 of module GameOfLife: 18432
    2221:0   |||||||||line 14, col 33 to line 14, col 54 of module GameOfLife: 18432
    2221:0   ||||||||||line 14, col 33 to line 14, col 36 of module GameOfLife: 18432
    2221:0   ||||||||||line 14, col 40 to line 14, col 54 of module GameOfLife: 18432
    2221:0   |||||||||||line 14, col 44 to line 14, col 44 of module GameOfLife: 16128
    2221:0   |||||||||||line 14, col 47 to line 14, col 53 of module GameOfLife: 18432
    2221:0   ||||||||line 28, col 20 to line 28, col 21 of module GameOfLife: 2304
    2221:0   |||||||||line 19, col 1 to line 23, col 48 of module GameOfLife: 2304
    2221:0   ||||||||||line 20, col 34 to line 23, col 48 of module GameOfLife: 18432
    2221:0   |||||||||||line 20, col 39 to line 22, col 56 of module GameOfLife: 18432
    2221:0   ||||||||||||line 20, col 42 to line 20, col 55 of module GameOfLife: 18432
    2221:0   |||||||||||||line 20, col 42 to line 20, col 46 of module GameOfLife: 18432
    2221:0   |||||||||||||line 20, col 51 to line 20, col 55 of module GameOfLife: 16128
    2221:0   ||||||||||||line 21, col 42 to line 21, col 55 of module GameOfLife: 14080
    2221:0   |||||||||||||line 21, col 42 to line 21, col 46 of module GameOfLife: 14080
    2221:0   |||||||||||||line 21, col 51 to line 21, col 55 of module GameOfLife: 12032
    2221:0   ||||||||||||line 22, col 42 to line 22, col 56 of module GameOfLife: 10240
    2221:0   ||||||||||line 19, col 17 to line 20, col 28 of module GameOfLife: 2304
    2221:0   ||||||||line 28, col 24 to line 28, col 29 of module GameOfLife: 2304
    2221:0   |||||||line 31, col 57 to line 31, col 57 of module GameOfLife: 2304
    2221:0   ||||||line 31, col 64 to line 31, col 69 of module GameOfLife: 2304
    2221:0   ||||line 32, col 39 to line 32, col 62 of module GameOfLife: 3372
    2221:0   |||||line 32, col 39 to line 32, col 46 of module GameOfLife: 3372
    2221:0   |||||line 32, col 51 to line 32, col 62 of module GameOfLife: 2304
    2221:0   ||||||line 32, col 51 to line 32, col 58 of module GameOfLife: 2304
    2775:0   |||||||line 27, col 27 to line 27, col 70 of module GameOfLife: 2304:18432
    2221:0   ||||||||line 27, col 28 to line 27, col 49 of module GameOfLife: 18432
    2221:0   ||||||||line 27, col 66 to line 27, col 69 of module GameOfLife: 2304
    2775:0   |||||||line 25, col 25 to line 26, col 58 of module GameOfLife: 2304:59904
    2221:0   ||||||||line 26, col 45 to line 26, col 57 of module GameOfLife: 20736
    2775:0   ||||||||line 25, col 32 to line 26, col 41 of module GameOfLife: 2304:41472
    2775:0   |||||||||line 25, col 32 to line 25, col 41 of module GameOfLife: 2304:9216
    2221:0   ||||||||||line 25, col 33 to line 25, col 34 of module GameOfLife: 2304
    2775:0   |||||||||line 26, col 32 to line 26, col 41 of module GameOfLife: 2304:29952
    2221:0   ||||||||||line 26, col 33 to line 26, col 34 of module GameOfLife: 2304
    2221:0   |||||||line 28, col 16 to line 28, col 30 of module GameOfLife: 2304
    2221:0   ||||||||line 12, col 14 to line 14, col 54 of module GameOfLife: 20736
    2221:0   |||||||||line 12, col 17 to line 12, col 22 of module GameOfLife: 20736
    2221:0   |||||||||line 13, col 38 to line 13, col 58 of module GameOfLife: 18432
    2221:0   |||||||||line 14, col 33 to line 14, col 54 of module GameOfLife: 18432
    2221:0   ||||||||||line 14, col 33 to line 14, col 36 of module GameOfLife: 18432
    2221:0   ||||||||||line 14, col 40 to line 14, col 54 of module GameOfLife: 18432
    2221:0   |||||||||||line 14, col 44 to line 14, col 44 of module GameOfLife: 16128
    2221:0   |||||||||||line 14, col 47 to line 14, col 53 of module GameOfLife: 18432
    2221:0   ||||||||line 28, col 20 to line 28, col 21 of module GameOfLife: 2304
    2221:0   |||||||||line 19, col 1 to line 23, col 48 of module GameOfLife: 2304
    2221:0   ||||||||||line 20, col 34 to line 23, col 48 of module GameOfLife: 18432
    2221:0   |||||||||||line 20, col 39 to line 22, col 56 of module GameOfLife: 18432
    2221:0   ||||||||||||line 20, col 42 to line 20, col 55 of module GameOfLife: 18432
    2221:0   |||||||||||||line 20, col 42 to line 20, col 46 of module GameOfLife: 18432
    2221:0   |||||||||||||line 20, col 51 to line 20, col 55 of module GameOfLife: 16128
    2221:0   ||||||||||||line 21, col 42 to line 21, col 55 of module GameOfLife: 14080
    2221:0   |||||||||||||line 21, col 42 to line 21, col 46 of module GameOfLife: 14080
    2221:0   |||||||||||||line 21, col 51 to line 21, col 55 of module GameOfLife: 12032
    2221:0   ||||||||||||line 22, col 42 to line 22, col 56 of module GameOfLife: 10240
    2221:0   ||||||||||line 19, col 17 to line 20, col 28 of module GameOfLife: 2304
    2221:0   ||||||||line 28, col 24 to line 28, col 29 of module GameOfLife: 2304
    2221:0   |||||||line 32, col 57 to line 32, col 57 of module GameOfLife: 2304
    2221:0   |||line 33, col 38 to line 33, col 41 of module GameOfLife: 1740
    2221:0   |||line 34, col 38 to line 34, col 42 of module GameOfLife: 2868
    2221:0   ||line 31, col 24 to line 31, col 26 of module GameOfLife: 512
    2774:0 <TypeOK line 17, col 1 to line 17, col 6 of module GameOfLife>
    2221:0   line 17, col 11 to line 17, col 35 of module GameOfLife: 512
    2202:0 End of statistics.
    2199:0 1024 states generated, 512 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 1.
    2268:0 The average outdegree of the complete state graph is 0 (minimum is 0, the maximum 0 and the 95th percentile is 0).
---*)
