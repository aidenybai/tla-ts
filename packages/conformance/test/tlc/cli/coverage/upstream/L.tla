(*---
description: Ported from TLC's LCoverageTest.
source: tlatools/org.lamport.tlatools/test/tlc2/tool/coverage/LCoverageTest.java
outcome: success
config: |
  SPECIFICATION
  Spec
args:
  - -coverage
  - "9999"
  - -deadlock
---*)
------------------------------ MODULE L ------------------------------
EXTENDS Naturals

VARIABLE v

ChooseOne(S, P(_)) == CHOOSE x \in S : P(x) /\ \A y \in S : P(y)

Spec == v = ChooseOne({1}, LAMBDA x : TRUE) /\ [][UNCHANGED v]_v

============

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
    2779:0 <v line 16, col 10 to line 16, col 10 of module L>: 0
    2773:0 <Action line 20, col 9 to line 20, col 43 of module L>: 1:1
    2221:0   line 20, col 9 to line 20, col 43 of module L: 1
    2221:0   |line 20, col 13 to line 20, col 43 of module L: 1
    2221:0   ||line 18, col 23 to line 18, col 64 of module L: 1
    2221:0   |||line 18, col 40 to line 18, col 64 of module L: 1
    2221:0   ||||line 18, col 40 to line 18, col 43 of module L: 1
    2221:0   |||||line 20, col 39 to line 20, col 42 of module L: 2
    2221:0   ||||line 18, col 48 to line 18, col 64 of module L: 1
    2221:0   |||||line 18, col 61 to line 18, col 64 of module L: 1
    2221:0   ||||||line 20, col 39 to line 20, col 42 of module L: 2
    2221:0   |||||line 18, col 57 to line 18, col 57 of module L: 1
    2221:0   |||line 18, col 36 to line 18, col 36 of module L: 1
    2775:0   ||line 20, col 23 to line 20, col 25 of module L: 1:3
    2221:0   ||line 20, col 39 to line 20, col 42 of module L: 2
    2772:0 <Action line 20, col 51 to line 20, col 61 of module L>: 0:1
    2221:0   line 20, col 51 to line 20, col 61 of module L: 1
    2202:0 End of statistics.
    2199:0 2 states generated, 1 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 1.
    2268:0 The average outdegree of the complete state graph is 0 (minimum is 0, the maximum 0 and the 95th percentile is 0).
---*)
