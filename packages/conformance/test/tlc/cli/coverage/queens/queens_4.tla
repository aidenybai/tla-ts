(*---
description: -coverage counts Queens on a board of side 4. The spec uses nested quantifiers, set filters and a set of functions.
source: tlaplus/Examples specifications/N-Queens/Queens.tla
outcome: success
config: |
  CONSTANT N = 4
  SPECIFICATION Spec
  INVARIANTS TypeInvariant Invariant
  PROPERTY Termination
  CHECK_DEADLOCK FALSE
args:
  - -coverage
  - "9999"
includes:
  - Queens.tla
  - Queens.tla
---*)
---- MODULE queens_4 ----
EXTENDS Queens
====

(*--- recorded
all:
  exit: 0
  transcript: |-
    2212:0 Implied-temporal checking--satisfiability problem has 1 branches.
    2190:0 Finished computing initial states: 1 distinct state generated at <date>.
    2192:0 Checking temporal properties for the complete state space with 785 total distinct states at (<date>)
    2267:0 Finished checking temporal properties in <time> at <date>
    2193:0 Model checking completed. No error has been found.
      Estimates of the probability that TLC did not check all reachable states
      because two distinct states had the same fingerprint:
      calculated (optimistic):  val = 9.3E-14
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <todo line 45, col 11 to line 45, col 14 of module Queens>: 795
    2779:0 <sols line 45, col 17 to line 45, col 20 of module Queens>: 4
    2773:0 <Init line 47, col 1 to line 47, col 4 of module Queens>: 1:1
    2775:0   line 47, col 19 to line 47, col 27 of module Queens: 1:12
    2221:0   |line 47, col 21 to line 47, col 25 of module Queens: 1
    2221:0   line 48, col 12 to line 48, col 20 of module Queens: 1
    2775:0   |line 48, col 19 to line 48, col 20 of module Queens: 1:678
    2772:0 <PlaceQueen line 50, col 1 to line 50, col 10 of module Queens>: 784:2969
    2221:0   line 58, col 10 to line 58, col 17 of module Queens: 2969
    2221:0   line 59, col 15 to line 59, col 37 of module Queens: 840
    2221:0   line 60, col 15 to line 60, col 38 of module Queens: 840
    2221:0   |line 60, col 23 to line 60, col 38 of module Queens: 840
    2221:0   ||line 60, col 23 to line 60, col 26 of module Queens: 840
    2221:0   ||line 60, col 35 to line 60, col 38 of module Queens: 840
    2775:0   |||line 57, col 15 to line 57, col 48 of module Queens: 840:2300
    2221:0   ||||line 57, col 17 to line 57, col 33 of module Queens: 392
    2221:0   ||||line 57, col 43 to line 57, col 46 of module Queens: 840
    2775:0   |||||line 55, col 15 to line 56, col 73 of module Queens: 840:1232
    2221:0   ||||||line 55, col 30 to line 56, col 71 of module Queens: 3360
    2221:0   |||||||line 55, col 32 to line 56, col 71 of module Queens: 3360
    2221:0   ||||||||line 56, col 35 to line 56, col 71 of module Queens: 6664
    2221:0   |||||||||line 20, col 3 to line 22, col 34 of module Queens: 6664
    2221:0   ||||||||||line 20, col 6 to line 20, col 26 of module Queens: 6664
    2221:0   ||||||||||line 21, col 6 to line 21, col 34 of module Queens: 5040
    2221:0   ||||||||||line 22, col 6 to line 22, col 34 of module Queens: 4368
    2221:0   |||||||||line 56, col 44 to line 56, col 60 of module Queens: 6664
    2221:0   |||||||||line 56, col 63 to line 56, col 63 of module Queens: 6664
    2221:0   |||||||||line 56, col 66 to line 56, col 69 of module Queens: 6664
    2221:0   ||||||||line 55, col 41 to line 55, col 56 of module Queens: 3360
    2221:0   ||||||line 55, col 23 to line 55, col 26 of module Queens: 840
    2221:0   line 61, col 15 to line 61, col 51 of module Queens: 2129
    2221:0   |line 61, col 23 to line 61, col 51 of module Queens: 2129
    2221:0   ||line 61, col 24 to line 61, col 38 of module Queens: 2129
    2221:0   ||line 61, col 48 to line 61, col 51 of module Queens: 2129
    2775:0   |||line 57, col 15 to line 57, col 48 of module Queens: 2129:3827
    2221:0   ||||line 57, col 17 to line 57, col 33 of module Queens: 1684
    2221:0   ||||line 57, col 43 to line 57, col 46 of module Queens: 2129
    2775:0   |||||line 55, col 15 to line 56, col 73 of module Queens: 2129:3813
    2221:0   ||||||line 55, col 30 to line 56, col 71 of module Queens: 8516
    2221:0   |||||||line 55, col 32 to line 56, col 71 of module Queens: 8516
    2221:0   ||||||||line 56, col 35 to line 56, col 71 of module Queens: 11536
    2221:0   |||||||||line 20, col 3 to line 22, col 34 of module Queens: 11536
    2221:0   ||||||||||line 20, col 6 to line 20, col 26 of module Queens: 11536
    2221:0   ||||||||||line 21, col 6 to line 21, col 34 of module Queens: 8960
    2221:0   ||||||||||line 22, col 6 to line 22, col 34 of module Queens: 6832
    2221:0   |||||||||line 56, col 44 to line 56, col 60 of module Queens: 11536
    2221:0   |||||||||line 56, col 63 to line 56, col 63 of module Queens: 11536
    2221:0   |||||||||line 56, col 66 to line 56, col 69 of module Queens: 11536
    2221:0   ||||||||line 55, col 41 to line 55, col 56 of module Queens: 8516
    2221:0   ||||||line 55, col 23 to line 55, col 26 of module Queens: 2129
    2221:0   line 62, col 15 to line 62, col 26 of module Queens: 2129
    2221:0   line 50, col 29 to line 50, col 32 of module Queens: 785
    2774:0 <TypeInvariant line 67, col 1 to line 67, col 13 of module Queens>
    2221:0   line 68, col 3 to line 69, col 62 of module Queens: 785
    2221:0   |line 68, col 6 to line 68, col 62 of module Queens: 785
    2221:0   ||line 68, col 6 to line 68, col 32 of module Queens: 785
    2221:0   ||line 68, col 37 to line 68, col 62 of module Queens: 785
    2221:0   |||line 68, col 53 to line 68, col 62 of module Queens: 2969
    2221:0   |||line 68, col 46 to line 68, col 49 of module Queens: 785
    2221:0   |line 69, col 6 to line 69, col 62 of module Queens: 785
    2221:0   ||line 69, col 6 to line 69, col 32 of module Queens: 785
    2221:0   ||line 69, col 37 to line 69, col 62 of module Queens: 785
    2221:0   |||line 69, col 53 to line 69, col 62 of module Queens: 392
    2221:0   |||line 69, col 46 to line 69, col 49 of module Queens: 785
    2774:0 <Invariant line 73, col 1 to line 73, col 9 of module Queens>
    2221:0   line 74, col 3 to line 75, col 42 of module Queens: 785
    2221:0   |line 74, col 6 to line 74, col 29 of module Queens: 785
    2221:0   |line 75, col 6 to line 75, col 42 of module Queens: 785
    2221:0   ||line 75, col 6 to line 75, col 14 of module Queens: 785
    2221:0   ||line 75, col 19 to line 75, col 42 of module Queens: 1
    2202:0 End of statistics.
    2199:0 2970 states generated, 785 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 16.
    2268:0 The average outdegree of the complete state graph is 1 (minimum is 0, the maximum 6 and the 95th percentile is 4).
---*)
