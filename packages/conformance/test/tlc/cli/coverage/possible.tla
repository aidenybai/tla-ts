(*---
description: -coverage reports the action constraint that TLC generates for each _POSSIBLE condition.
ref: tlc2/tool/impl/SpecProcessor.java#processConfigPossible
outcome: success
config: |
  INIT Init
  NEXT Next
  _POSSIBLE AtOne WrapAround
args:
  - -coverage
  - "9999"
---*)
---- MODULE possible ----
EXTENDS Naturals
VARIABLE x
Init == x = 0
Next == x' = (x + 1) % 3
AtOne == x = 1
WrapAround == x = 2 /\ x' = 0
====

(*--- recorded
all:
  exit: 0
  transcript: |-
    2190:0 Finished computing initial states: 1 distinct state generated at <date>.
    2193:0 Model checking completed. No error has been found.
      Estimates of the probability that TLC did not check all reachable states
      because two distinct states had the same fingerprint:
      calculated (optimistic):  val = 1.6E-19
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <x line 15, col 10 to line 15, col 10 of module possible>: 2
    2773:0 <Init line 16, col 1 to line 16, col 4 of module possible>: 1:1
    2221:0   line 16, col 9 to line 16, col 13 of module possible: 1
    2772:0 <Next line 17, col 1 to line 17, col 4 of module possible>: 2:3
    2221:0   line 17, col 9 to line 17, col 24 of module possible: 3
    2778:0 <_PossibleAC_WrapAround_<id> line 6, col 1 to line 6, col 36 of module _PossibleModule_<id>>: 3:3
    2221:0   line 6, col 41 to line 6, col 72 of module _PossibleModule_<id>: 3
    2221:0   |line 11, col 5 to line 17, col 38 of module _Possible: 3
    2221:0   ||line 8, col 5 to line 8, col 72 of module _Possible: 3
    2221:0   |||line 8, col 27 to line 8, col 71 of module _Possible: 3
    2221:0   ||||line 8, col 30 to line 8, col 65 of module _Possible: 3
    2221:0   ||||line 8, col 68 to line 8, col 70 of module _Possible: 3
    2221:0   ||||line 12, col 9 to line 17, col 31 of module _Possible: 3
    2221:0   |||||line 12, col 12 to line 12, col 12 of module _Possible: 3
    2221:0   |||||line 14, col 13 to line 16, col 35 of module _Possible: 1
    2221:0   |||||line 17, col 14 to line 17, col 31 of module _Possible: 2
    2221:0   ||line 12, col 9 to line 17, col 31 of module _Possible: 3
    2221:0   |||line 12, col 12 to line 12, col 12 of module _Possible: 3
    2221:0   |||line 14, col 13 to line 16, col 35 of module _Possible: 1
    2221:0   |||line 17, col 14 to line 17, col 31 of module _Possible: 2
    2221:0   ||line 17, col 34 to line 17, col 37 of module _Possible: 3
    2221:0   |line 6, col 48 to line 6, col 57 of module _PossibleModule_<id>: 3
    2221:0   ||line 19, col 15 to line 19, col 29 of module possible: 3
    2221:0   |||line 19, col 15 to line 19, col 19 of module possible: 3
    2221:0   |||line 19, col 24 to line 19, col 29 of module possible: 1
    2778:0 <_PossibleAC_AtOne_<id> line 4, col 1 to line 4, col 31 of module _PossibleModule_<id>>: 4:4
    2221:0   line 4, col 36 to line 4, col 57 of module _PossibleModule_<id>: 4
    2221:0   |line 11, col 5 to line 17, col 38 of module _Possible: 4
    2221:0   ||line 8, col 5 to line 8, col 72 of module _Possible: 4
    2221:0   |||line 8, col 27 to line 8, col 71 of module _Possible: 4
    2221:0   ||||line 8, col 30 to line 8, col 65 of module _Possible: 4
    2221:0   ||||line 8, col 68 to line 8, col 70 of module _Possible: 4
    2221:0   ||||line 12, col 9 to line 17, col 31 of module _Possible: 4
    2221:0   |||||line 12, col 12 to line 12, col 12 of module _Possible: 4
    2221:0   |||||line 14, col 13 to line 16, col 35 of module _Possible: 1
    2221:0   |||||line 17, col 14 to line 17, col 31 of module _Possible: 3
    2221:0   ||line 12, col 9 to line 17, col 31 of module _Possible: 4
    2221:0   |||line 12, col 12 to line 12, col 12 of module _Possible: 4
    2221:0   |||line 14, col 13 to line 16, col 35 of module _Possible: 1
    2221:0   |||line 17, col 14 to line 17, col 31 of module _Possible: 3
    2221:0   ||line 17, col 34 to line 17, col 37 of module _Possible: 4
    2221:0   |line 4, col 43 to line 4, col 47 of module _PossibleModule_<id>: 4
    2202:0 End of statistics.
    2199:0 4 states generated, 3 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 3.
    2268:0 The average outdegree of the complete state graph is 1 (minimum is 0, the maximum 1 and the 95th percentile is 1).
---*)
