(*---
description: Ported from TLC's ICoverageTest.
source: tlatools/org.lamport.tlatools/test/tlc2/tool/coverage/ICoverageTest.java
outcome: success
config: |
  SPECIFICATION
  Spec
  INVARIANT
  Inv
args:
  - -coverage
  - "9999"
  - -deadlock
---*)
------------------------------ MODULE I ------------------------------
EXTENDS Naturals
VARIABLES x

F[ i \in {1,2,3,4,5} ] == 
   IF i = 1 THEN 1 ELSE F[i-1] + 1 \* Recursive Function Definition

N[n \in {1,2,3}] == 
    /\ UNCHANGED <<x>>

Spec == x \in {1,2,3,4,5} /\ [][\E i \in {1,2,3} : N[i] ]_x

Inv == \E i \in DOMAIN F: F[i] = x

============

(*--- recorded
all:
  exit: 0
  transcript: |-
    2269:0 Computed 2 initial states...
    2269:0 Computed 4 initial states...
    2190:0 Finished computing initial states: 5 distinct states generated at <date>.
    2193:0 Model checking completed. No error has been found.
      Estimates of the probability that TLC did not check all reachable states
      because two distinct states had the same fingerprint:
      calculated (optimistic):  val = 4.1E-18
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <x line 17, col 11 to line 17, col 11 of module I>: 0
    2773:0 <Action line 25, col 9 to line 25, col 25 of module I>: 5:5
    2221:0   line 25, col 9 to line 25, col 25 of module I: 5
    2775:0   |line 25, col 15 to line 25, col 25 of module I: 1:6
    2772:0 <Action line 25, col 52 to line 25, col 55 of module I>: 0:15
    2221:0   line 25, col 52 to line 25, col 52 of module I: 15
    2221:0   |line 22, col 1 to line 23, col 22 of module I: 15
    2221:0   ||line 23, col 8 to line 23, col 22 of module I: 15
    2221:0   ||line 22, col 9 to line 22, col 15 of module I: 15
    2221:0   line 25, col 54 to line 25, col 54 of module I: 15
    2774:0 <Inv line 27, col 1 to line 27, col 3 of module I>
    2221:0   line 27, col 8 to line 27, col 34 of module I: 5
    2221:0   |line 27, col 27 to line 27, col 34 of module I: 15
    2221:0   |line 27, col 17 to line 27, col 24 of module I: 5
    2202:0 End of statistics.
    2199:0 20 states generated, 5 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 1.
    2268:0 The average outdegree of the complete state graph is 0 (minimum is 0, the maximum 0 and the 95th percentile is 0).
---*)
