(*---
description: Ported from TLC's OCoverageTest.
source: tlatools/org.lamport.tlatools/test/tlc2/tool/coverage/OCoverageTest.java
outcome: success
config: |
  SPECIFICATION Spec
  INVARIANT Inv
  CHECK_DEADLOCK FALSE
args:
  - -coverage
  - "9999"
  - -deadlock
---*)
------------------------------ MODULE O ------------------------------
EXTENDS Naturals

\* Begin nested (inner) module
   ---- MODULE Inner ----
   EXTENDS Naturals

   VARIABLES y

   Step == /\ y < 3
           /\ y' = y + 1

   Bound == y <= 3
   =====
\* End nested (inner) module

VARIABLES x

(* One instantiation reached from both the next-state relation and the       *)
(* invariant. The expression substituted for y is counted separately for     *)
(* each of them, even though they share the Subst of the semantic graph.     *)
I == INSTANCE Inner WITH y <- x

Init == x = 0

Next == I!Step

Inv == I!Bound

Spec == Init /\ [][Next]_x

============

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
    2779:0 <x line 30, col 11 to line 30, col 11 of module O>: 3
    2773:0 <Init line 37, col 1 to line 37, col 4 of module O>: 1:1
    2221:0   line 37, col 9 to line 37, col 13 of module O: 1
    2772:0 <I!Step line 35, col 1 to line 35, col 1 of module O>: 3:3
    2221:0   line 35, col 31 to line 35, col 31 of module O: 7
    2221:0   line 23, col 15 to line 23, col 19 of module O: 3
    2221:0   |line 23, col 15 to line 23, col 15 of module O: 4
    2221:0   line 24, col 15 to line 24, col 24 of module O: 3
    2774:0 <Inv line 41, col 1 to line 41, col 3 of module O>
    2221:0   line 41, col 8 to line 41, col 14 of module O: 4
    2202:0 End of statistics.
    2199:0 4 states generated, 4 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 4.
    2268:0 The average outdegree of the complete state graph is 1 (minimum is 0, the maximum 1 and the 95th percentile is 1).
---*)
