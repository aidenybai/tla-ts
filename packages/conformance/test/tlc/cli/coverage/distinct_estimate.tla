(*---
description: -coverage estimates the distinct values of a variable that takes 4001 values, past the 2560 that TLC counts another way.
ref: tlc2/util/statistics/CountDistinct.java
outcome: success
config: |
  INIT Init
  NEXT Next
  CHECK_DEADLOCK FALSE
args:
  - -coverage
  - "9999"
---*)
---- MODULE distinct_estimate ----
EXTENDS Naturals
VARIABLES step, parity
Init == step = 0 /\ parity = {}
Next == step < 4000 /\ step' = step + 1 /\ parity' = {step % 2}
====

(*--- recorded
all:
  exit: 0
  transcript: |-
    2190:0 Finished computing initial states: 1 distinct state generated at <date>.
    2193:0 Model checking completed. No error has been found.
      Estimates of the probability that TLC did not check all reachable states
      because two distinct states had the same fingerprint:
      calculated (optimistic):  val = 0.0
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <parity line 15, col 17 to line 15, col 22 of module distinct_estimate>: 2
    2779:0 <step line 15, col 11 to line 15, col 14 of module distinct_estimate>: 8604
    2773:0 <Init line 16, col 1 to line 16, col 4 of module distinct_estimate>: 1:1
    2221:0   line 16, col 9 to line 16, col 31 of module distinct_estimate: 1
    2772:0 <Next line 17, col 1 to line 17, col 4 of module distinct_estimate>: 4000:4000
    2221:0   line 17, col 9 to line 17, col 19 of module distinct_estimate: 4000
    2221:0   |line 17, col 9 to line 17, col 12 of module distinct_estimate: 4001
    2221:0   line 17, col 24 to line 17, col 39 of module distinct_estimate: 4000
    2221:0   line 17, col 44 to line 17, col 63 of module distinct_estimate: 4000
    2202:0 End of statistics.
    2199:0 4001 states generated, 4001 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 4001.
    2268:0 The average outdegree of the complete state graph is 1 (minimum is 0, the maximum 1 and the 95th percentile is 1).
---*)
