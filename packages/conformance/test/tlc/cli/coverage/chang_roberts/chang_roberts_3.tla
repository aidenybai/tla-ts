(*---
description: -coverage counts ChangRoberts with a node count of 3. The spec uses EXCEPT, set differences and LET.
source: tlaplus/Examples specifications/chang_roberts/MCChangRoberts.tla
outcome: success
config: |
  CONSTANT N = 3
  INVARIANTS TypeOK Correctness
  PROPERTY Liveness
  SPECIFICATION Spec
  CHECK_DEADLOCK FALSE
args:
  - -coverage
  - "9999"
includes:
  - MCChangRoberts.tla
  - ChangRoberts.tla
---*)
---- MODULE chang_roberts_3 ----
EXTENDS MCChangRoberts
====

(*--- recorded
all:
  exit: 0
  transcript: |-
    2212:0 Implied-temporal checking--satisfiability problem has 1 branches.
    2269:0 Computed 2 initial states...
    2269:0 Computed 4 initial states...
    2190:0 Finished computing initial states: 8 distinct states generated at <date>.
    2192:0 Checking temporal properties for the complete state space with 137 total distinct states at (<date>)
    2267:0 Finished checking temporal properties in <time> at <date>
    2193:0 Model checking completed. No error has been found.
      Estimates of the probability that TLC did not check all reachable states
      because two distinct states had the same fingerprint:
      calculated (optimistic):  val = 6.7E-16
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <state line 4, col 32 to line 4, col 36 of module MCChangRoberts>: 11
    2779:0 <msgs line 4, col 11 to line 4, col 14 of module MCChangRoberts>: 31
    2779:0 <initiator line 4, col 21 to line 4, col 29 of module MCChangRoberts>: 8
    2779:0 <pc line 4, col 17 to line 4, col 18 of module MCChangRoberts>: 7
    2773:0 <Init line 72, col 1 to line 72, col 4 of module ChangRoberts (7 1 7 21)>: 8:8
    2221:0   line 7, col 1 to line 7, col 21 of module MCChangRoberts: 24
    2221:0   line 7, col 1 to line 7, col 21 of module MCChangRoberts: 18
    2775:0   line 73, col 19 to line 73, col 37 of module ChangRoberts: 1:3
    2775:0   |line 73, col 35 to line 73, col 36 of module ChangRoberts: 3:470
    2221:0   |line 73, col 26 to line 73, col 29 of module ChangRoberts: 1
    2775:0   line 75, col 26 to line 75, col 42 of module ChangRoberts: 1:24
    2221:0   |line 75, col 27 to line 75, col 30 of module ChangRoberts: 1
    2221:0   |line 75, col 35 to line 75, col 41 of module ChangRoberts: 1
    2775:0   line 76, col 20 to line 76, col 81 of module ChangRoberts: 8:24
    2221:0   |line 76, col 39 to line 76, col 80 of module ChangRoberts: 24
    2221:0   |line 76, col 30 to line 76, col 33 of module ChangRoberts: 8
    2221:0   line 77, col 12 to line 77, col 43 of module ChangRoberts: 8
    2775:0   |line 77, col 17 to line 77, col 43 of module ChangRoberts: 8:24
    2221:0   ||line 77, col 27 to line 77, col 33 of module ChangRoberts: 8
    2772:0 <Action line 7, col 1 to line 7, col 21 of module MCChangRoberts>: 129:240
    2221:0   line 7, col 1 to line 7, col 21 of module MCChangRoberts: 1248
    2221:0   line 7, col 1 to line 7, col 21 of module MCChangRoberts: 129
    2221:0   line 7, col 1 to line 7, col 21 of module MCChangRoberts: 414
    2221:0   line 7, col 1 to line 7, col 21 of module MCChangRoberts: 192
    2221:0   line 7, col 1 to line 7, col 21 of module MCChangRoberts: 543
    2221:0   line 7, col 1 to line 7, col 21 of module MCChangRoberts: 222
    2221:0   line 79, col 16 to line 79, col 30 of module ChangRoberts: 561
    2221:0   |line 79, col 16 to line 79, col 23 of module ChangRoberts: 432
    2221:0   line 80, col 19 to line 80, col 33 of module ChangRoberts: 129
    2221:0   line 81, col 27 to line 81, col 81 of module ChangRoberts: 66
    2221:0   |line 81, col 35 to line 81, col 81 of module ChangRoberts: 66
    2221:0   ||line 81, col 36 to line 81, col 39 of module ChangRoberts: 66
    2221:0   ||line 81, col 50 to line 81, col 59 of module ChangRoberts: 66
    2221:0   |||line 29, col 12 to line 29, col 33 of module ChangRoberts: 66
    2221:0   ||||line 29, col 15 to line 29, col 17 of module ChangRoberts: 66
    2221:0   ||||line 29, col 31 to line 29, col 33 of module ChangRoberts: 44
    2221:0   |||line 81, col 55 to line 81, col 58 of module ChangRoberts: 66
    2221:0   ||line 81, col 64 to line 81, col 80 of module ChangRoberts: 66
    2775:0   |||line 81, col 71 to line 81, col 80 of module ChangRoberts: 66:889
    2221:0   ||||line 81, col 72 to line 81, col 79 of module ChangRoberts: 66
    2221:0   line 82, col 24 to line 83, col 38 of module ChangRoberts: 63
    2221:0   line 84, col 16 to line 84, col 47 of module ChangRoberts: 129
    2221:0   line 85, col 16 to line 85, col 47 of module ChangRoberts: 129
    2221:0   line 104, col 18 to line 104, col 21 of module ChangRoberts: 432
    2221:0   line 87, col 16 to line 87, col 30 of module ChangRoberts: 528
    2221:0   |line 87, col 16 to line 87, col 23 of module ChangRoberts: 432
    2221:0   line 90, col 23 to line 90, col 42 of module ChangRoberts: 111
    2221:0   line 91, col 31 to line 91, col 80 of module ChangRoberts: 36
    2221:0   |line 91, col 39 to line 91, col 80 of module ChangRoberts: 36
    2221:0   ||line 91, col 40 to line 91, col 44 of module ChangRoberts: 36
    2221:0   ||line 91, col 55 to line 91, col 64 of module ChangRoberts: 36
    2221:0   |||line 29, col 12 to line 29, col 33 of module ChangRoberts: 36
    2221:0   ||||line 29, col 15 to line 29, col 17 of module ChangRoberts: 36
    2221:0   ||||line 29, col 31 to line 29, col 33 of module ChangRoberts: 17
    2221:0   |||line 91, col 60 to line 91, col 63 of module ChangRoberts: 36
    2221:0   ||line 91, col 69 to line 91, col 79 of module ChangRoberts: 36
    2775:0   |||line 91, col 76 to line 91, col 79 of module ChangRoberts: 36:309
    2221:0   ||||line 91, col 77 to line 91, col 78 of module ChangRoberts: 36
    2221:0   line 92, col 31 to line 92, col 44 of module ChangRoberts: 36
    2221:0   line 93, col 34 to line 93, col 46 of module ChangRoberts: 75
    2221:0   line 94, col 42 to line 94, col 81 of module ChangRoberts: 24
    2221:0   line 95, col 42 to line 95, col 91 of module ChangRoberts: 24
    2221:0   |line 95, col 50 to line 95, col 91 of module ChangRoberts: 24
    2221:0   ||line 95, col 51 to line 95, col 55 of module ChangRoberts: 24
    2221:0   ||line 95, col 66 to line 95, col 75 of module ChangRoberts: 24
    2221:0   |||line 29, col 12 to line 29, col 33 of module ChangRoberts: 24
    2221:0   ||||line 29, col 15 to line 29, col 17 of module ChangRoberts: 24
    2221:0   ||||line 29, col 31 to line 29, col 33 of module ChangRoberts: 11
    2221:0   |||line 95, col 71 to line 95, col 74 of module ChangRoberts: 24
    2221:0   ||line 95, col 80 to line 95, col 90 of module ChangRoberts: 24
    2775:0   |||line 95, col 87 to line 95, col 90 of module ChangRoberts: 24:131
    2221:0   ||||line 95, col 88 to line 95, col 89 of module ChangRoberts: 24
    2221:0   line 96, col 42 to line 96, col 54 of module ChangRoberts: 51
    2221:0   line 97, col 45 to line 97, col 57 of module ChangRoberts: 51
    2221:0   line 98, col 50 to line 98, col 91 of module ChangRoberts: 17
    2221:0   line 99, col 50 to line 100, col 66 of module ChangRoberts: 34
    2221:0   line 88, col 26 to line 88, col 35 of module ChangRoberts: 303
    2221:0   line 101, col 16 to line 101, col 47 of module ChangRoberts: 111
    2221:0   line 102, col 16 to line 102, col 34 of module ChangRoberts: 111
    2221:0   line 104, col 30 to line 104, col 33 of module ChangRoberts: 432
    2221:0   line 110, col 33 to line 110, col 36 of module ChangRoberts: 432
    2221:0   line 110, col 22 to line 110, col 25 of module ChangRoberts: 144
    2221:0   line 107, col 19 to line 107, col 56 of module ChangRoberts: 144
    2221:0   line 108, col 19 to line 108, col 32 of module ChangRoberts: 0
    2774:0 <TypeOK line 7, col 1 to line 7, col 21 of module MCChangRoberts>
    2221:0   line 7, col 1 to line 7, col 21 of module MCChangRoberts: 137
    2221:0   line 7, col 1 to line 7, col 21 of module MCChangRoberts: 137
    2221:0   line 7, col 1 to line 7, col 21 of module MCChangRoberts: 137
    2221:0   line 7, col 1 to line 7, col 21 of module MCChangRoberts: 137
    2221:0   line 7, col 1 to line 7, col 21 of module MCChangRoberts: 137
    2221:0   line 7, col 1 to line 7, col 21 of module MCChangRoberts: 137
    2221:0   line 122, col 3 to line 125, col 48 of module ChangRoberts: 137
    2221:0   |line 122, col 6 to line 122, col 42 of module ChangRoberts: 137
    2221:0   |line 123, col 6 to line 123, col 51 of module ChangRoberts: 137
    2221:0   ||line 123, col 6 to line 123, col 9 of module ChangRoberts: 137
    2221:0   ||line 123, col 15 to line 123, col 51 of module ChangRoberts: 137
    2221:0   |||line 123, col 16 to line 123, col 19 of module ChangRoberts: 137
    2221:0   |||line 123, col 24 to line 123, col 50 of module ChangRoberts: 137
    2221:0   ||||line 123, col 31 to line 123, col 50 of module ChangRoberts: 137
    2221:0   |||||line 123, col 32 to line 123, col 36 of module ChangRoberts: 411
    2221:0   |||||line 123, col 46 to line 123, col 49 of module ChangRoberts: 137
    2221:0   |line 124, col 6 to line 124, col 36 of module ChangRoberts: 137
    2221:0   |line 125, col 6 to line 125, col 48 of module ChangRoberts: 137
    2774:0 <Correctness line 7, col 1 to line 7, col 21 of module MCChangRoberts>
    2221:0   line 7, col 1 to line 7, col 21 of module MCChangRoberts: 17
    2221:0   line 7, col 1 to line 7, col 21 of module MCChangRoberts: 137
    2221:0   line 7, col 1 to line 7, col 21 of module MCChangRoberts: 14
    2221:0   line 7, col 1 to line 7, col 21 of module MCChangRoberts: 137
    2221:0   line 132, col 3 to line 136, col 43 of module ChangRoberts: 137
    2221:0   |line 132, col 19 to line 136, col 43 of module ChangRoberts: 411
    2221:0   ||line 132, col 19 to line 132, col 34 of module ChangRoberts: 411
    2221:0   ||line 133, col 6 to line 136, col 43 of module ChangRoberts: 17
    2221:0   |||line 133, col 9 to line 133, col 20 of module ChangRoberts: 17
    2221:0   |||line 134, col 9 to line 136, col 43 of module ChangRoberts: 17
    2221:0   ||||line 135, col 12 to line 136, col 43 of module ChangRoberts: 34
    2221:0   |||||line 135, col 15 to line 135, col 31 of module ChangRoberts: 34
    2221:0   |||||line 136, col 15 to line 136, col 43 of module ChangRoberts: 34
    2221:0   ||||||line 136, col 15 to line 136, col 26 of module ChangRoberts: 34
    2221:0   ||||||line 136, col 31 to line 136, col 43 of module ChangRoberts: 20
    2221:0   ||||line 134, col 18 to line 134, col 27 of module ChangRoberts: 17
    2221:0   |line 132, col 12 to line 132, col 15 of module ChangRoberts: 137
    2202:0 End of statistics.
    2199:0 227 states generated, 137 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 10.
    2268:0 The average outdegree of the complete state graph is 1 (minimum is 0, the maximum 3 and the 95th percentile is 3).
---*)
