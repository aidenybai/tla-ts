(*---
description: Ported from TLC's ACoverageTest.
source: tlatools/org.lamport.tlatools/test/tlc2/tool/coverage/ACoverageTest.java
outcome: success
config: |
  INIT Init
  NEXT Next
args:
  - -coverage
  - "9999"
  - -deadlock
---*)
---------------------------- MODULE A ----------------------------
EXTENDS Naturals, FiniteSets
VARIABLE x

Op1(S) == \A e \in SUBSET S : Cardinality(e) >= 0

Init == /\ x = 0
        /\ Op1(1..17)

\* Max(s)
Op2(n) == CHOOSE i \in 1..n : \A j \in ((1..n) \ {i}) : i > j

A(n) == x' = Op2(n)

B(n) == x' = Op2(n)

Next == A(10) \/ B(3)
=============================================================================

(*--- recorded
all:
  exit: 0
  transcript: |-
    2190:0 Finished computing initial states: 1 distinct state generated at <date>.
    2193:0 Model checking completed. No error has been found.
      Estimates of the probability that TLC did not check all reachable states
      because two distinct states had the same fingerprint:
      calculated (optimistic):  val = 6.5E-19
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <x line 15, col 10 to line 15, col 10 of module A>: 2
    2773:0 <Init line 19, col 1 to line 19, col 4 of module A>: 1:1
    2221:0   line 19, col 12 to line 19, col 16 of module A: 1
    2221:0   line 20, col 12 to line 20, col 21 of module A: 1
    2221:0   |line 17, col 11 to line 17, col 49 of module A: 1
    2221:0   ||line 17, col 31 to line 17, col 49 of module A: 131072
    2221:0   ||line 17, col 20 to line 17, col 27 of module A: 1
    2221:0   |line 20, col 16 to line 20, col 20 of module A: 1
    2772:0 <A line 25, col 1 to line 25, col 4 of module A>: 1:3
    2221:0   line 25, col 9 to line 25, col 19 of module A: 3
    2221:0   |line 25, col 14 to line 25, col 19 of module A: 3
    2221:0   ||line 23, col 11 to line 23, col 61 of module A: 3
    2221:0   |||line 23, col 31 to line 23, col 61 of module A: 30
    2221:0   ||||line 23, col 57 to line 23, col 61 of module A: 162
    2221:0   ||||line 23, col 41 to line 23, col 52 of module A: 30
    2221:0   |||line 23, col 24 to line 23, col 27 of module A: 3
    2221:0   ||line 25, col 18 to line 25, col 18 of module A: 3
    2772:0 <B line 27, col 1 to line 27, col 4 of module A>: 1:3
    2221:0   line 27, col 9 to line 27, col 19 of module A: 3
    2221:0   |line 27, col 14 to line 27, col 19 of module A: 3
    2221:0   ||line 23, col 11 to line 23, col 61 of module A: 3
    2221:0   |||line 23, col 31 to line 23, col 61 of module A: 9
    2221:0   ||||line 23, col 57 to line 23, col 61 of module A: 15
    2221:0   ||||line 23, col 41 to line 23, col 52 of module A: 9
    2221:0   |||line 23, col 24 to line 23, col 27 of module A: 3
    2221:0   ||line 27, col 18 to line 27, col 18 of module A: 3
    2202:0 End of statistics.
    2199:0 7 states generated, 3 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 2.
    2268:0 The average outdegree of the complete state graph is 1 (minimum is 0, the maximum 2 and the 95th percentile is 2).
---*)
