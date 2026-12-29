(*---
description: -coverage prints no line for UNCHANGED passed as an operator argument.
ref: tlc2/tool/coverage/CostModelCreator.java#preVisit
outcome: success
config: |
  INIT Init
  NEXT Next
  PROPERTY Property
args:
  - -coverage
  - "9999"
---*)
---- MODULE unchanged_as_argument ----
EXTENDS Naturals
VARIABLE x
Init == x = 0
Next == x' = 1 - x
Test(Op(_)) == Op(x) \/ TRUE
Property == [][Test(UNCHANGED)]_x
====

(*--- recorded
all:
  exit: 0
  transcript: |-
    2190:0 Finished computing initial states: 1 distinct state generated at <date>.
    2193:0 Model checking completed. No error has been found.
      Estimates of the probability that TLC did not check all reachable states
      because two distinct states had the same fingerprint:
      calculated (optimistic):  val = 1.1E-19
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <x line 15, col 10 to line 15, col 10 of module unchanged_as_argument>: 1
    2773:0 <Init line 16, col 1 to line 16, col 4 of module unchanged_as_argument>: 1:1
    2221:0   line 16, col 9 to line 16, col 13 of module unchanged_as_argument: 1
    2772:0 <Next line 17, col 1 to line 17, col 4 of module unchanged_as_argument>: 1:2
    2221:0   line 17, col 9 to line 17, col 18 of module unchanged_as_argument: 2
    2774:0 <Action line 19, col 15 to line 19, col 33 of module unchanged_as_argument>
    2221:0   line 19, col 15 to line 19, col 33 of module unchanged_as_argument: 2
    2221:0   |line 19, col 16 to line 19, col 30 of module unchanged_as_argument: 2
    2221:0   ||line 18, col 16 to line 18, col 28 of module unchanged_as_argument: 2
    2221:0   |||line 18, col 16 to line 18, col 20 of module unchanged_as_argument: 2
    2221:0   ||||line 18, col 19 to line 18, col 19 of module unchanged_as_argument: 4
    2221:0   |||line 18, col 25 to line 18, col 28 of module unchanged_as_argument: 2
    2202:0 End of statistics.
    2199:0 3 states generated, 2 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 2.
    2268:0 The average outdegree of the complete state graph is 1 (minimum is 0, the maximum 1 and the 95th percentile is 1).
---*)
