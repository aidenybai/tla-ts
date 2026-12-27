(*---
description: Ported from TLC's ImpliedCoverageTest.
source: tlatools/org.lamport.tlatools/test/tlc2/tool/coverage/ImpliedCoverageTest.java
outcome: success
config: |
  SPECIFICATION Spec
  PROPERTY Property
  CHECK_DEADLOCK FALSE
args:
  - -coverage
  - "9999"
  - -deadlock
---*)
----------------------------- MODULE Implied -----------------------------
EXTENDS Naturals

VARIABLE x

Init == x = 0
Next == x < 2 /\ x' = x + 1
Spec == Init /\ [][Next]_x

InitProperty == x \in Nat
ActionProperty == x' \in Nat
Property == InitProperty /\ [][ActionProperty]_x

=============================================================================

(*--- recorded
all:
  exit: 0
  transcript: |-
    2190:0 Finished computing initial states: 1 distinct state generated at <date>.
    2193:0 Model checking completed. No error has been found.
      Estimates of the probability that TLC did not check all reachable states
      because two distinct states had the same fingerprint:
      calculated (optimistic):  val = 0.0
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <x line 17, col 10 to line 17, col 10 of module Implied>: 2
    2773:0 <Init line 19, col 1 to line 19, col 4 of module Implied>: 1:1
    2221:0   line 19, col 9 to line 19, col 13 of module Implied: 1
    2772:0 <Next line 20, col 1 to line 20, col 4 of module Implied>: 2:2
    2221:0   line 20, col 9 to line 20, col 13 of module Implied: 2
    2221:0   |line 20, col 9 to line 20, col 9 of module Implied: 3
    2221:0   line 20, col 18 to line 20, col 27 of module Implied: 2
    2774:0 <Action line 23, col 17 to line 23, col 25 of module Implied>
    2221:0   line 23, col 17 to line 23, col 25 of module Implied: 1
    2774:0 <Action line 25, col 31 to line 25, col 48 of module Implied>
    2221:0   line 25, col 31 to line 25, col 48 of module Implied: 2
    2202:0 End of statistics.
    2199:0 3 states generated, 3 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 3.
    2268:0 The average outdegree of the complete state graph is 1 (minimum is 0, the maximum 1 and the 95th percentile is 1).
---*)
