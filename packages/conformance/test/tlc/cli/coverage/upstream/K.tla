(*---
description: Ported from TLC's KCoverageTest.
source: tlatools/org.lamport.tlatools/test/tlc2/tool/coverage/KCoverageTest.java
outcome: success
config: |
  SPECIFICATION
  Spec
args:
  - -coverage
  - "9999"
  - -deadlock
---*)
------------------------------ MODULE K ------------------------------

EXTENDS Naturals

Foo(Op(_), S) == \A s \in S: Op(s)

Bar(S) == Foo(LAMBDA e: e \in Nat, S)

VARIABLE x

Spec == x = Bar({1,2,3}) /\ [][UNCHANGED x]_x 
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
    2779:0 <x line 21, col 10 to line 21, col 10 of module K>: 0
    2773:0 <Action line 23, col 9 to line 23, col 24 of module K>: 1:1
    2221:0   line 23, col 9 to line 23, col 24 of module K: 1
    2221:0   |line 23, col 13 to line 23, col 24 of module K: 1
    2221:0   ||line 19, col 11 to line 19, col 37 of module K: 1
    2221:0   |||line 17, col 18 to line 17, col 34 of module K: 1
    2221:0   ||||line 17, col 30 to line 17, col 34 of module K: 3
    2221:0   ||||line 17, col 27 to line 17, col 27 of module K: 1
    2221:0   |||line 19, col 25 to line 19, col 33 of module K: 3
    2221:0   |||line 19, col 36 to line 19, col 36 of module K: 1
    2775:0   ||line 23, col 17 to line 23, col 23 of module K: 1:4
    2772:0 <Action line 23, col 32 to line 23, col 42 of module K>: 0:1
    2221:0   line 23, col 32 to line 23, col 42 of module K: 1
    2202:0 End of statistics.
    2199:0 2 states generated, 1 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 1.
    2268:0 The average outdegree of the complete state graph is 0 (minimum is 0, the maximum 0 and the 95th percentile is 0).
---*)
