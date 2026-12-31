(*---
description: Ported from TLC's DCoverageTest.
source: tlatools/org.lamport.tlatools/test/tlc2/tool/coverage/DCoverageTest.java
outcome: success
config: |
  SPECIFICATION Spec
args:
  - -coverage
  - "9999"
  - -deadlock
---*)
---------------------------- MODULE D ----------------------------
EXTENDS Naturals
VARIABLE x

Init == x = 0

(* No endless recursion in Coverage/Cost with RECURSIVE. *)
RECURSIVE fact(_)
fact(n) == IF n = 1 THEN 1 ELSE n * fact(n - 1)

A == x' = fact(3)

B == x' = fact(9)

Next == A \/ B

Spec == Init /\ [][Next]_<<x>>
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
    2779:0 <x line 14, col 10 to line 14, col 10 of module D>: 2
    2773:0 <Init line 16, col 1 to line 16, col 4 of module D>: 1:1
    2221:0   line 16, col 9 to line 16, col 13 of module D: 1
    2772:0 <A line 22, col 1 to line 22, col 1 of module D>: 1:3
    2221:0   line 22, col 6 to line 22, col 17 of module D: 3
    2221:0   |line 22, col 11 to line 22, col 17 of module D: 3
    2221:0   ||line 20, col 12 to line 20, col 47 of module D: 9
    2221:0   |||line 20, col 15 to line 20, col 19 of module D: 9
    2221:0   |||line 20, col 33 to line 20, col 47 of module D: 6
    2772:0 <B line 24, col 1 to line 24, col 1 of module D>: 1:3
    2221:0   line 24, col 6 to line 24, col 17 of module D: 3
    2221:0   |line 24, col 11 to line 24, col 17 of module D: 3
    2221:0   ||line 20, col 12 to line 20, col 47 of module D: 27
    2221:0   |||line 20, col 15 to line 20, col 19 of module D: 27
    2221:0   |||line 20, col 33 to line 20, col 47 of module D: 24
    2202:0 End of statistics.
    2199:0 7 states generated, 3 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 2.
    2268:0 The average outdegree of the complete state graph is 1 (minimum is 0, the maximum 2 and the 95th percentile is 2).
---*)
