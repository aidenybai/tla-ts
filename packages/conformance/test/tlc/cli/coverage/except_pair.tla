(*---
description: "-coverage counts the pair in f[a, b] and in [f EXCEPT ![a, b] = e] on its own line."
ref: tlc2/tool/impl/Tool.java#evalApplImpl
outcome: success
config: |
  INIT Init
  NEXT Next
  CHECK_DEADLOCK FALSE
args:
  - -coverage
  - "9999"
---*)
---- MODULE except_pair ----
EXTENDS Naturals
VARIABLE grid
Pick(row, column) == CHOOSE other \in {1, 2} : other = column \/ row > 2
Init == grid = [row \in {1, 2}, column \in {1, 2} |-> 0]
Next == \E row, column \in {1, 2} :
  /\ grid[row, Pick(row, column)] < 2
  /\ grid' = [grid EXCEPT ![row, Pick(row, column)] = @ + 1, ![column, row] = @]
====

(*--- recorded
all:
  exit: 0
  transcript: |-
    2190:0 Finished computing initial states: 1 distinct state generated at <date>.
    2193:0 Model checking completed. No error has been found.
      Estimates of the probability that TLC did not check all reachable states
      because two distinct states had the same fingerprint:
      calculated (optimistic):  val = 6.0E-16
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <grid line 15, col 10 to line 15, col 13 of module except_pair>: 71
    2773:0 <Init line 17, col 1 to line 17, col 4 of module except_pair>: 1:1
    2221:0   line 17, col 9 to line 17, col 56 of module except_pair: 1
    2775:0   |line 17, col 16 to line 17, col 56 of module except_pair: 1:4
    2775:0   ||line 17, col 25 to line 17, col 30 of module except_pair: 1:7
    2775:0   ||line 17, col 44 to line 17, col 49 of module except_pair: 1:3
    2772:0 <Next line 18, col 1 to line 18, col 4 of module except_pair (19 3 20 80)>: 80:216
    2221:0   line 19, col 6 to line 19, col 37 of module except_pair: 216
    2221:0   |line 19, col 6 to line 19, col 33 of module except_pair: 324
    2221:0   ||line 19, col 6 to line 19, col 9 of module except_pair: 324
    2221:0   ||line 19, col 6 to line 19, col 33 of module except_pair: 324
    2221:0   |||line 19, col 11 to line 19, col 13 of module except_pair: 324
    2221:0   |||line 19, col 16 to line 19, col 32 of module except_pair: 324
    2221:0   ||||line 16, col 22 to line 16, col 72 of module except_pair: 324
    2221:0   |||||line 16, col 48 to line 16, col 72 of module except_pair: 486
    2221:0   ||||||line 16, col 48 to line 16, col 61 of module except_pair: 486
    2221:0   ||||||line 16, col 66 to line 16, col 72 of module except_pair: 162
    2775:0   |||||line 16, col 39 to line 16, col 44 of module except_pair: 324:486
    2221:0   ||||line 19, col 21 to line 19, col 23 of module except_pair: 162
    2221:0   ||||line 19, col 26 to line 19, col 31 of module except_pair: 324
    2221:0   line 20, col 6 to line 20, col 80 of module except_pair: 216
    2221:0   |line 20, col 14 to line 20, col 80 of module except_pair: 216
    2221:0   ||line 20, col 15 to line 20, col 18 of module except_pair: 216
    2221:0   ||line 20, col 28 to line 20, col 51 of module except_pair: 216
    2221:0   |||line 20, col 29 to line 20, col 31 of module except_pair: 216
    2221:0   |||line 20, col 34 to line 20, col 50 of module except_pair: 216
    2221:0   ||||line 16, col 22 to line 16, col 72 of module except_pair: 216
    2221:0   |||||line 16, col 48 to line 16, col 72 of module except_pair: 324
    2221:0   ||||||line 16, col 48 to line 16, col 61 of module except_pair: 324
    2221:0   ||||||line 16, col 66 to line 16, col 72 of module except_pair: 108
    2775:0   |||||line 16, col 39 to line 16, col 44 of module except_pair: 216:324
    2221:0   ||||line 20, col 39 to line 20, col 41 of module except_pair: 108
    2221:0   ||||line 20, col 44 to line 20, col 49 of module except_pair: 216
    2221:0   ||line 20, col 55 to line 20, col 59 of module except_pair: 216
    2221:0   ||line 20, col 62 to line 20, col 79 of module except_pair: 216
    2202:0 End of statistics.
    2199:0 217 states generated, 81 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 9.
    2268:0 The average outdegree of the complete state graph is 1 (minimum is 0, the maximum 4 and the 95th percentile is 3).
---*)
