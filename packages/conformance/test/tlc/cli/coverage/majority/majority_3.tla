(*---
description: -coverage counts Majority with a sequence limit of 3. The spec uses UNION, Cardinality of a set filter and fair actions.
source: tlaplus/Examples specifications/Majority/MCMajority.tla
outcome: success
config: |
  SPECIFICATION Spec
  CONSTANTS
      A = A
      B = B
      C = C
      bound = 3
      Seq <- BoundedSeq
  INVARIANTS
    TypeOK
    Correct
    Inv
  CHECK_DEADLOCK FALSE
args:
  - -coverage
  - "9999"
includes:
  - MCMajority.tla
  - Majority.tla
---*)
---- MODULE majority_3 ----
EXTENDS MCMajority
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
    2190:0 Finished computing initial states: 120 distinct states generated at <date>.
    2193:0 Model checking completed. No error has been found.
      Estimates of the probability that TLC did not check all reachable states
      because two distinct states had the same fingerprint:
      calculated (optimistic):  val = 9.4E-16
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <i line 13, col 16 to line 13, col 16 of module MCMajority>: 3
    2779:0 <cnt line 13, col 25 to line 13, col 27 of module MCMajority>: 4
    2779:0 <seq line 13, col 11 to line 13, col 13 of module MCMajority>: 39
    2779:0 <cand line 13, col 19 to line 13, col 22 of module MCMajority>: 3
    2773:0 <Init line 37, col 1 to line 37, col 4 of module Majority (15 1 15 17)>: 120:120
    2221:0   line 15, col 1 to line 15, col 17 of module MCMajority: 41
    2221:0   line 38, col 16 to line 38, col 25 of module Majority: 1
    2221:0   |line 11, col 18 to line 11, col 59 of module MCMajority: 1
    2775:0   ||line 11, col 24 to line 11, col 59 of module MCMajority: 1:48
    2775:0   |||line 11, col 26 to line 11, col 38 of module MCMajority: 4:186
    2221:0   ||||line 11, col 27 to line 11, col 32 of module MCMajority: 4
    2221:0   ||||line 11, col 37 to line 11, col 37 of module MCMajority: 4
    2221:0   |||line 11, col 48 to line 11, col 57 of module MCMajority: 1
    2221:0   |line 38, col 20 to line 38, col 24 of module Majority: 1
    2221:0   line 40, col 8 to line 40, col 21 of module Majority: 40
    2221:0   line 41, col 8 to line 41, col 14 of module Majority: 120
    2772:0 <Action line 15, col 1 to line 15, col 17 of module MCMajority>: 102:180
    2221:0   line 15, col 1 to line 15, col 17 of module MCMajority: 135
    2221:0   line 15, col 1 to line 15, col 17 of module MCMajority: 627
    2221:0   line 15, col 1 to line 15, col 17 of module MCMajority: 585
    2221:0   line 15, col 1 to line 15, col 17 of module MCMajority: 627
    2221:0   line 44, col 8 to line 44, col 20 of module Majority: 180
    2221:0   |line 44, col 8 to line 44, col 8 of module Majority: 222
    2221:0   |line 44, col 13 to line 44, col 20 of module Majority: 222
    2221:0   line 45, col 8 to line 45, col 29 of module Majority: 180
    2221:0   line 46, col 14 to line 46, col 20 of module Majority: 315
    2221:0   |line 46, col 14 to line 46, col 16 of module Majority: 180
    2221:0   line 47, col 14 to line 47, col 27 of module Majority: 135
    2221:0   line 48, col 14 to line 48, col 21 of module Majority: 135
    2221:0   line 49, col 14 to line 49, col 20 of module Majority: 195
    2221:0   |line 49, col 14 to line 49, col 16 of module Majority: 180
    2221:0   line 49, col 25 to line 49, col 37 of module Majority: 60
    2221:0   |line 49, col 25 to line 49, col 28 of module Majority: 45
    2221:0   |line 49, col 32 to line 49, col 37 of module Majority: 45
    2221:0   line 50, col 14 to line 50, col 25 of module Majority: 15
    2221:0   line 51, col 14 to line 51, col 27 of module Majority: 15
    2221:0   line 52, col 14 to line 52, col 20 of module Majority: 210
    2221:0   |line 52, col 14 to line 52, col 16 of module Majority: 180
    2221:0   line 52, col 25 to line 52, col 37 of module Majority: 75
    2221:0   |line 52, col 25 to line 52, col 28 of module Majority: 45
    2221:0   |line 52, col 32 to line 52, col 37 of module Majority: 45
    2221:0   line 53, col 14 to line 53, col 25 of module Majority: 30
    2221:0   line 54, col 14 to line 54, col 27 of module Majority: 30
    2774:0 <TypeOK line 15, col 1 to line 15, col 17 of module MCMajority>
    2221:0   line 15, col 1 to line 15, col 17 of module MCMajority: 222
    2221:0   line 15, col 1 to line 15, col 17 of module MCMajority: 222
    2221:0   line 15, col 1 to line 15, col 17 of module MCMajority: 222
    2221:0   line 15, col 1 to line 15, col 17 of module MCMajority: 222
    2221:0   line 15, col 1 to line 15, col 17 of module MCMajority: 222
    2221:0   line 32, col 5 to line 35, col 18 of module Majority: 222
    2221:0   |line 32, col 8 to line 32, col 25 of module Majority: 222
    2221:0   ||line 32, col 8 to line 32, col 10 of module Majority: 222
    2221:0   ||line 32, col 16 to line 32, col 25 of module Majority: 222
    2221:0   |||line 11, col 18 to line 11, col 59 of module MCMajority: 222
    2775:0   ||||line 11, col 24 to line 11, col 59 of module MCMajority: 222:810
    2775:0   |||||line 11, col 26 to line 11, col 38 of module MCMajority: 888:31746
    2221:0   ||||||line 11, col 27 to line 11, col 32 of module MCMajority: 888
    2221:0   ||||||line 11, col 37 to line 11, col 37 of module MCMajority: 888
    2221:0   |||||line 11, col 48 to line 11, col 57 of module MCMajority: 222
    2221:0   |||line 32, col 20 to line 32, col 24 of module Majority: 222
    2221:0   |line 33, col 8 to line 33, col 28 of module Majority: 222
    2221:0   |line 34, col 8 to line 34, col 21 of module Majority: 222
    2221:0   |line 35, col 8 to line 35, col 18 of module Majority: 222
    2774:0 <Correct line 15, col 1 to line 15, col 17 of module MCMajority>
    2221:0   line 15, col 1 to line 15, col 17 of module MCMajority: 27
    2221:0   line 15, col 1 to line 15, col 17 of module MCMajority: 222
    2221:0   line 15, col 1 to line 15, col 17 of module MCMajority: 42
    2221:0   line 15, col 1 to line 15, col 17 of module MCMajority: 222
    2221:0   line 70, col 5 to line 71, col 62 of module Majority: 222
    2221:0   |line 70, col 5 to line 70, col 16 of module Majority: 222
    2221:0   |line 71, col 5 to line 71, col 62 of module Majority: 42
    2221:0   ||line 71, col 22 to line 71, col 62 of module Majority: 126
    2221:0   |||line 71, col 22 to line 71, col 50 of module Majority: 126
    2221:0   ||||line 71, col 22 to line 71, col 39 of module Majority: 126
    2221:0   |||||line 71, col 26 to line 71, col 39 of module Majority: 126
    2221:0   ||||||line 66, col 19 to line 66, col 50 of module Majority: 126
    2221:0   |||||||line 64, col 27 to line 64, col 59 of module Majority: 126
    2221:0   ||||||||line 64, col 39 to line 64, col 58 of module Majority: 126
    2221:0   |||||||||line 62, col 25 to line 62, col 57 of module Majority: 126
    2221:0   ||||||||||line 62, col 46 to line 62, col 55 of module Majority: 306
    2221:0   ||||||||||line 62, col 33 to line 62, col 42 of module Majority: 126
    2221:0   |||||||||line 64, col 55 to line 64, col 55 of module Majority: 117
    2221:0   |||||||||line 64, col 57 to line 64, col 57 of module Majority: 126
    2221:0   |||||||line 66, col 37 to line 66, col 37 of module Majority: 117
    2221:0   |||||||line 66, col 40 to line 66, col 49 of module Majority: 126
    2221:0   ||||||line 71, col 38 to line 71, col 38 of module Majority: 117
    2221:0   ||||line 71, col 43 to line 71, col 50 of module Majority: 126
    2221:0   |||line 71, col 55 to line 71, col 62 of module Majority: 27
    2221:0   ||line 71, col 14 to line 71, col 18 of module Majority: 42
    2774:0 <Inv line 15, col 1 to line 15, col 17 of module MCMajority>
    2221:0   line 15, col 1 to line 15, col 17 of module MCMajority: 222
    2221:0   line 15, col 1 to line 15, col 17 of module MCMajority: 102
    2221:0   line 15, col 1 to line 15, col 17 of module MCMajority: 222
    2221:0   line 15, col 1 to line 15, col 17 of module MCMajority: 222
    2221:0   line 15, col 1 to line 15, col 17 of module MCMajority: 222
    2221:0   line 75, col 5 to line 77, col 75 of module Majority: 222
    2221:0   |line 75, col 8 to line 75, col 40 of module Majority: 222
    2221:0   ||line 75, col 8 to line 75, col 10 of module Majority: 222
    2221:0   ||line 75, col 15 to line 75, col 40 of module Majority: 222
    2221:0   |||line 64, col 27 to line 64, col 59 of module Majority: 222
    2221:0   ||||line 64, col 39 to line 64, col 58 of module Majority: 222
    2221:0   |||||line 62, col 25 to line 62, col 57 of module Majority: 222
    2221:0   ||||||line 62, col 46 to line 62, col 55 of module Majority: 192
    2221:0   ||||||line 62, col 33 to line 62, col 42 of module Majority: 222
    2221:0   |||||line 64, col 55 to line 64, col 55 of module Majority: 102
    2221:0   |||||line 64, col 57 to line 64, col 57 of module Majority: 222
    2221:0   |||line 75, col 33 to line 75, col 36 of module Majority: 102
    2221:0   |||line 75, col 39 to line 75, col 39 of module Majority: 222
    2221:0   |line 76, col 8 to line 76, col 60 of module Majority: 222
    2221:0   ||line 76, col 8 to line 76, col 45 of module Majority: 222
    2221:0   |||line 76, col 13 to line 76, col 44 of module Majority: 222
    2221:0   ||||line 76, col 13 to line 76, col 38 of module Majority: 222
    2221:0   |||||line 64, col 27 to line 64, col 59 of module Majority: 222
    2221:0   ||||||line 64, col 39 to line 64, col 58 of module Majority: 222
    2221:0   |||||||line 62, col 25 to line 62, col 57 of module Majority: 222
    2221:0   ||||||||line 62, col 46 to line 62, col 55 of module Majority: 192
    2221:0   ||||||||line 62, col 33 to line 62, col 42 of module Majority: 222
    2221:0   |||||||line 64, col 55 to line 64, col 55 of module Majority: 102
    2221:0   |||||||line 64, col 57 to line 64, col 57 of module Majority: 222
    2221:0   |||||line 76, col 31 to line 76, col 34 of module Majority: 102
    2221:0   |||||line 76, col 37 to line 76, col 37 of module Majority: 222
    2221:0   ||||line 76, col 42 to line 76, col 44 of module Majority: 222
    2221:0   ||line 76, col 50 to line 76, col 60 of module Majority: 222
    2221:0   |line 77, col 8 to line 77, col 75 of module Majority: 222
    2221:0   ||line 77, col 34 to line 77, col 75 of module Majority: 444
    2221:0   |||line 77, col 34 to line 77, col 60 of module Majority: 444
    2221:0   ||||line 77, col 38 to line 77, col 60 of module Majority: 444
    2221:0   |||||line 64, col 27 to line 64, col 59 of module Majority: 444
    2221:0   ||||||line 64, col 39 to line 64, col 58 of module Majority: 444
    2221:0   |||||||line 62, col 25 to line 62, col 57 of module Majority: 444
    2221:0   ||||||||line 62, col 46 to line 62, col 55 of module Majority: 384
    2221:0   ||||||||line 62, col 33 to line 62, col 42 of module Majority: 444
    2221:0   |||||||line 64, col 55 to line 64, col 55 of module Majority: 204
    2221:0   |||||||line 64, col 57 to line 64, col 57 of module Majority: 444
    2221:0   |||||line 77, col 56 to line 77, col 56 of module Majority: 204
    2221:0   |||||line 77, col 59 to line 77, col 59 of module Majority: 444
    2221:0   |||line 77, col 65 to line 77, col 75 of module Majority: 444
    2221:0   ||line 77, col 17 to line 77, col 30 of module Majority: 222
    2202:0 End of statistics.
    2199:0 300 states generated, 222 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 4.
    2268:0 The average outdegree of the complete state graph is 0 (minimum is 0, the maximum 1 and the 95th percentile is 1).
---*)
