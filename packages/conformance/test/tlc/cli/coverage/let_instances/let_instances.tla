(*---
description: -coverage adds up the counts of a definition that two instances of one module in a LET share.
ref: tlc2/tool/coverage/CostModelNode.java#addChild
outcome: success
config: |
  INIT Init
  NEXT Next
  CHECK_DEADLOCK FALSE
  INVARIANT Bounded
args:
  - -coverage
  - "9999"
includes:
  - Tally.tla
---*)
---- MODULE let_instances ----
EXTENDS Naturals
VARIABLES low, high
Init == low = 0 /\ high = 0
Next ==
  LET Low == INSTANCE Tally WITH count <- low, limit <- 2
      High == INSTANCE Tally WITH count <- high, limit <- 3
  IN  \/ Low!Step /\ UNCHANGED high
      \/ High!Step /\ UNCHANGED low
Bounded ==
  LET Low == INSTANCE Tally WITH count <- low, limit <- 3
      High == INSTANCE Tally WITH count <- high, limit <- 4
  IN  Low!Below /\ High!Below
====

(*--- recorded
all:
  exit: 0
  transcript: |-
    2190:0 Finished computing initial states: 1 distinct state generated at <date>.
    2193:0 Model checking completed. No error has been found.
      Estimates of the probability that TLC did not check all reachable states
      because two distinct states had the same fingerprint:
      calculated (optimistic):  val = 3.9E-18
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <low line 18, col 11 to line 18, col 13 of module let_instances>: 3
    2779:0 <high line 18, col 16 to line 18, col 19 of module let_instances>: 4
    2773:0 <Init line 19, col 1 to line 19, col 4 of module let_instances>: 1:1
    2221:0   line 19, col 9 to line 19, col 27 of module let_instances: 1
    2772:0 <Next line 20, col 1 to line 20, col 4 of module let_instances (23 10 23 35)>: 2:8
    2221:0   line 21, col 43 to line 21, col 45 of module let_instances: 20
    2221:0   line 5, col 10 to line 5, col 22 of module Tally: 8
    2221:0   |line 5, col 10 to line 5, col 14 of module Tally: 12
    2221:0   |line 5, col 18 to line 5, col 22 of module Tally: 12
    2221:0   line 6, col 18 to line 6, col 35 of module Tally: 8
    2221:0   line 23, col 22 to line 23, col 35 of module let_instances: 8
    2772:0 <Next line 20, col 1 to line 20, col 4 of module let_instances (24 10 24 35)>: 9:9
    2221:0   line 22, col 44 to line 22, col 47 of module let_instances: 21
    2221:0   line 5, col 10 to line 5, col 22 of module Tally: 9
    2221:0   |line 5, col 10 to line 5, col 14 of module Tally: 12
    2221:0   |line 5, col 18 to line 5, col 22 of module Tally: 12
    2221:0   line 6, col 18 to line 6, col 35 of module Tally: 9
    2221:0   line 24, col 23 to line 24, col 35 of module let_instances: 9
    2774:0 <Bounded line 25, col 1 to line 25, col 7 of module let_instances>
    2221:0   line 5, col 10 to line 5, col 22 of module Tally: 24
    2221:0   line 28, col 7 to line 28, col 29 of module let_instances: 12
    2202:0 End of statistics.
    2199:0 18 states generated, 12 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 6.
    2268:0 The average outdegree of the complete state graph is 1 (minimum is 0, the maximum 2 and the 95th percentile is 2).
---*)
