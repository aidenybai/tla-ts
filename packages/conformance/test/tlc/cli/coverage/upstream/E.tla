(*---
description: Ported from TLC's ECoverageTest.
source: tlatools/org.lamport.tlatools/test/tlc2/tool/coverage/ECoverageTest.java
outcome: success
config: |
  INIT Init
  NEXT Next
  CONSTANT Op <- Forty2
args:
  - -coverage
  - "9999"
  - -deadlock
---*)
---------------------------- MODULE E ----------------------------
CONSTANT Op(_)

VARIABLE x

Id(n) == SUBSET {1,2,3}

Forty2(n) == Id(n)

Init == x = 0

Next == x' \in Op(x)
=============================================================================

(*--- recorded
all:
  exit: 0
  transcript: |-
    2190:0 Finished computing initial states: 1 distinct state generated at <date>.
    2193:0 Model checking completed. No error has been found.
      Estimates of the probability that TLC did not check all reachable states
      because two distinct states had the same fingerprint:
      calculated (optimistic):  val = 3.1E-17
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <x line 17, col 10 to line 17, col 10 of module E>: 8
    2773:0 <Init line 23, col 1 to line 23, col 4 of module E>: 1:1
    2221:0   line 23, col 9 to line 23, col 13 of module E: 1
    2772:0 <Next line 25, col 1 to line 25, col 4 of module E>: 8:72
    2221:0   line 25, col 9 to line 25, col 20 of module E: 72
    2221:0   |line 25, col 16 to line 25, col 20 of module E: 9
    2202:0 End of statistics.
    2199:0 73 states generated, 9 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 2.
    2268:0 The average outdegree of the complete state graph is 1 (minimum is 0, the maximum 8 and the 95th percentile is 8).
---*)
