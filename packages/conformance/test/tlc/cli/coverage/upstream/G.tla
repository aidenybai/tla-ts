(*---
description: Ported from TLC's GCoverageTest.
source: tlatools/org.lamport.tlatools/test/tlc2/tool/coverage/GCoverageTest.java
outcome: success
config: |
  INIT Init
  NEXT Next
  INVARIANT Prop
args:
  - -coverage
  - "9999"
  - -deadlock
---*)
---------------------------- MODULE G ----------------------------
VARIABLES u1

vars == << u1 >>

Init == /\ u1 = TRUE

Next == /\ UNCHANGED vars
        /\ UNCHANGED <<u1>>
        /\ UNCHANGED u1

Prop == ENABLED Next
=============================================================================

(*--- recorded
all:
  exit: 0
  transcript: |-
    2190:0 Finished computing initial states: 1 distinct state generated at <date>.
    2193:0 Model checking completed. No error has been found.
      Estimates of the probability that TLC did not check all reachable states
      because two distinct states had the same fingerprint:
      calculated (optimistic):  val = 5.4E-20
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <u1 line 15, col 11 to line 15, col 12 of module G>: 0
    2773:0 <Init line 19, col 1 to line 19, col 4 of module G>: 1:1
    2221:0   line 19, col 9 to line 19, col 20 of module G: 1
    2772:0 <Next line 21, col 1 to line 21, col 4 of module G>: 0:1
    2221:0   line 21, col 12 to line 21, col 25 of module G: 1
    2221:0   line 22, col 12 to line 22, col 27 of module G: 2
    2221:0   line 23, col 12 to line 23, col 23 of module G: 2
    2774:0 <Prop line 25, col 1 to line 25, col 4 of module G>
    2221:0   line 25, col 9 to line 25, col 20 of module G: 1
    2221:0   |line 21, col 12 to line 21, col 25 of module G: 1
    2221:0   |line 22, col 12 to line 22, col 27 of module G: 1
    2221:0   |line 23, col 12 to line 23, col 23 of module G: 1
    2202:0 End of statistics.
    2199:0 2 states generated, 1 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 1.
    2268:0 The average outdegree of the complete state graph is 0 (minimum is 0, the maximum 0 and the 95th percentile is 0).
---*)
