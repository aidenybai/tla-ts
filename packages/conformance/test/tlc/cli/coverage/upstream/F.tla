(*---
description: Ported from TLC's FCoverageTest.
source: tlatools/org.lamport.tlatools/test/tlc2/tool/coverage/FCoverageTest.java
outcome: success
config: |
  INIT Init
  NEXT Next
args:
  - -coverage
  - "9999"
  - -deadlock
---*)
---------------------------- MODULE F ----------------------------
EXTENDS Naturals

VARIABLE x

Op(S, P(_), Q(_, _)) == { s \in S : P(s) /\ Q(s, TRUE) }

Init == x \in Op({1,2,3,4,5}, LAMBDA s: s > 1, LAMBDA odd, b: odd % 2 # 0 /\ b) 

Next == UNCHANGED x
=============================================================================

(*--- recorded
all:
  exit: 0
  transcript: |-
    2190:0 Finished computing initial states: 2 distinct states generated at <date>.
    2193:0 Model checking completed. No error has been found.
      Estimates of the probability that TLC did not check all reachable states
      because two distinct states had the same fingerprint:
      calculated (optimistic):  val = 2.2E-19
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <x line 16, col 10 to line 16, col 10 of module F>: 0
    2773:0 <Init line 20, col 1 to line 20, col 4 of module F>: 2:2
    2221:0   line 20, col 9 to line 20, col 79 of module F: 2
    2221:0   |line 20, col 15 to line 20, col 79 of module F: 1
    2775:0   ||line 18, col 25 to line 18, col 56 of module F: 1:3
    2221:0   |||line 18, col 37 to line 18, col 54 of module F: 5
    2221:0   ||||line 18, col 37 to line 18, col 40 of module F: 5
    2221:0   ||||line 18, col 45 to line 18, col 54 of module F: 4
    2221:0   |||||line 18, col 47 to line 18, col 47 of module F: 4
    2221:0   |||||line 18, col 50 to line 18, col 53 of module F: 2
    2221:0   |||||line 20, col 63 to line 20, col 78 of module F: 4
    2221:0   ||||||line 20, col 63 to line 20, col 73 of module F: 4
    2221:0   ||||||line 20, col 78 to line 20, col 78 of module F: 2
    2221:0   |||line 18, col 33 to line 18, col 33 of module F: 1
    2775:0   ||line 20, col 18 to line 20, col 28 of module F: 1:6
    2221:0   ||line 20, col 41 to line 20, col 45 of module F: 5
    2221:0   ||line 20, col 63 to line 20, col 78 of module F: 4
    2221:0   |||line 20, col 63 to line 20, col 73 of module F: 4
    2221:0   |||line 20, col 78 to line 20, col 78 of module F: 2
    2772:0 <Next line 22, col 1 to line 22, col 4 of module F>: 0:2
    2221:0   line 22, col 9 to line 22, col 19 of module F: 2
    2202:0 End of statistics.
    2199:0 4 states generated, 2 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 1.
    2268:0 The average outdegree of the complete state graph is 0 (minimum is 0, the maximum 0 and the 95th percentile is 0).
---*)
