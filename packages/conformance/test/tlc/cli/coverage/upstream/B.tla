(*---
description: Ported from TLC's BCoverageTest.
source: tlatools/org.lamport.tlatools/test/tlc2/tool/coverage/BCoverageTest.java
outcome: success
config: |
  INIT Init
  NEXT Next
args:
  - -coverage
  - "9999"
  - -deadlock
---*)
---------------------------- MODULE B ----------------------------
VARIABLE x

Init == x = FALSE

Switch(var) == ~var

A == x' = Switch(x)

B == x' = Switch(x)

Next == A \/ B
=============================================================================

(*--- recorded
all:
  exit: 0
  transcript: |-
    2190:0 Finished computing initial states: 1 distinct state generated at <date>.
    2193:0 Model checking completed. No error has been found.
      Estimates of the probability that TLC did not check all reachable states
      because two distinct states had the same fingerprint:
      calculated (optimistic):  val = 3.3E-19
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <x line 14, col 10 to line 14, col 10 of module B>: 1
    2773:0 <Init line 16, col 1 to line 16, col 4 of module B>: 1:1
    2221:0   line 16, col 9 to line 16, col 17 of module B: 1
    2772:0 <A line 20, col 1 to line 20, col 1 of module B>: 1:2
    2221:0   line 20, col 6 to line 20, col 19 of module B: 2
    2772:0 <B line 22, col 1 to line 22, col 1 of module B>: 0:2
    2221:0   line 22, col 6 to line 22, col 19 of module B: 2
    2202:0 End of statistics.
    2199:0 5 states generated, 2 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 2.
    2268:0 The average outdegree of the complete state graph is 1 (minimum is 0, the maximum 1 and the 95th percentile is 1).
---*)
