(*---
description: -coverage counts the prefixes of a conjunction and of a disjunction written on one line.
ref: tlc2/tool/coverage/CostModelCreator.java#preVisit
outcome: success
config: |
  INIT Init
  NEXT Next
  CHECK_DEADLOCK FALSE
  INVARIANTS Both Either
args:
  - -coverage
  - "9999"
---*)
---- MODULE junction_chains ----
EXTENDS Naturals
VARIABLES x, y
Init == x = 0 /\ y = 0
Next == x < 5 /\ y < 3 /\ x + y < 6 /\ \/ x' = x + 1 /\ y' = y
                                       \/ x > 1 /\ x' = x /\ y' = y + 1
Both == ~(x > 1 /\ y > 0 /\ x < 3 /\ y > 5)
Either == x < 2 \/ y < 1 \/ x < 4 \/ y < 9
====

(*--- recorded
all:
  exit: 0
  transcript: |-
    2190:0 Finished computing initial states: 1 distinct state generated at <date>.
    2193:0 Model checking completed. No error has been found.
      Estimates of the probability that TLC did not check all reachable states
      because two distinct states had the same fingerprint:
      calculated (optimistic):  val = 3.3E-18
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <x line 16, col 11 to line 16, col 11 of module junction_chains>: 5
    2779:0 <y line 16, col 14 to line 16, col 14 of module junction_chains>: 4
    2773:0 <Init line 17, col 1 to line 17, col 4 of module junction_chains>: 1:1
    2221:0   line 17, col 9 to line 17, col 22 of module junction_chains: 1
    2772:0 <Next line 18, col 1 to line 18, col 4 of module junction_chains>: 14:18
    2221:0   line 18, col 9 to line 18, col 13 of module junction_chains: 10
    2221:0   |line 18, col 9 to line 18, col 9 of module junction_chains: 15
    2221:0   line 18, col 18 to line 18, col 22 of module junction_chains: 10
    2221:0   |line 18, col 18 to line 18, col 18 of module junction_chains: 13
    2221:0   line 18, col 27 to line 18, col 35 of module junction_chains: 10
    2221:0   |line 18, col 27 to line 18, col 31 of module junction_chains: 11
    2221:0   line 18, col 43 to line 18, col 62 of module junction_chains: 10
    2221:0   line 19, col 43 to line 19, col 47 of module junction_chains: 8
    2221:0   |line 19, col 43 to line 19, col 43 of module junction_chains: 10
    2221:0   line 19, col 52 to line 19, col 57 of module junction_chains: 8
    2221:0   line 19, col 62 to line 19, col 71 of module junction_chains: 8
    2774:0 <Both line 20, col 1 to line 20, col 4 of module junction_chains>
    2221:0   line 20, col 9 to line 20, col 43 of module junction_chains: 15
    2221:0   |line 20, col 11 to line 20, col 42 of module junction_chains: 15
    2221:0   ||line 20, col 11 to line 20, col 33 of module junction_chains: 15
    2221:0   |||line 20, col 11 to line 20, col 24 of module junction_chains: 15
    2221:0   ||||line 20, col 11 to line 20, col 15 of module junction_chains: 15
    2221:0   ||||line 20, col 20 to line 20, col 24 of module junction_chains: 13
    2221:0   |||line 20, col 29 to line 20, col 33 of module junction_chains: 9
    2221:0   ||line 20, col 38 to line 20, col 42 of module junction_chains: 3
    2774:0 <Either line 21, col 1 to line 21, col 6 of module junction_chains>
    2221:0   line 21, col 11 to line 21, col 42 of module junction_chains: 15
    2221:0   |line 21, col 11 to line 21, col 33 of module junction_chains: 15
    2221:0   ||line 21, col 11 to line 21, col 24 of module junction_chains: 15
    2221:0   |||line 21, col 11 to line 21, col 15 of module junction_chains: 15
    2221:0   |||line 21, col 20 to line 21, col 24 of module junction_chains: 13
    2221:0   ||line 21, col 29 to line 21, col 33 of module junction_chains: 9
    2221:0   |line 21, col 38 to line 21, col 42 of module junction_chains: 3
    2202:0 End of statistics.
    2199:0 19 states generated, 15 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 7.
    2268:0 The average outdegree of the complete state graph is 1 (minimum is 0, the maximum 2 and the 95th percentile is 2).
---*)
