(*---
description: Ported from TLC's MCoverageTest.
source: tlatools/org.lamport.tlatools/test/tlc2/tool/coverage/MCoverageTest.java
outcome: success
config: |
  SPECIFICATION
  Spec
args:
  - -coverage
  - "9999"
  - -deadlock
---*)
------------------------------ MODULE M ------------------------------
EXTENDS Naturals, FiniteSets

VARIABLES active, color, tpos, tcolor
vars == <<active, color, tpos, tcolor>>

Nodes == 0 .. 2
Color == {"white", "black"}

TypeOK ==
  /\ active \in [Nodes -> BOOLEAN]    \* status of nodes (active or passive)
  /\ color \in [Nodes -> Color]       \* color of nodes
  /\ tpos \in Nodes                   \* token position
  /\ tcolor \in Color                 \* token color

Init ==
  /\ active \in [{23,42,56} -> BOOLEAN]
  /\ color \in [Nodes -> Color]
  /\ tpos \in Nodes
  /\ tcolor = "black"

Next ==
  /\ active' \in [{23,42,56} -> BOOLEAN]
  /\ color' \in [Nodes -> Color]
  /\ tpos' \in Nodes
  /\ tcolor' = "black"
  
Spec ==
  Init /\ [][Next]_vars

============

(*--- recorded
all:
  exit: 0
  transcript: |-
    2269:0 Computed 2 initial states...
    2269:0 Computed 4 initial states...
    2269:0 Computed 8 initial states...
    2269:0 Computed 16 initial states...
    2269:0 Computed 32 initial states...
    2269:0 Computed 64 initial states...
    2269:0 Computed 128 initial states...
    2190:0 Finished computing initial states: 192 distinct states generated at <date>.
    2193:0 Model checking completed. No error has been found.
      Estimates of the probability that TLC did not check all reachable states
      because two distinct states had the same fingerprint:
      calculated (optimistic):  val = 3.8E-13
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <tpos line 16, col 26 to line 16, col 29 of module M>: 0
    2779:0 <active line 16, col 11 to line 16, col 16 of module M>: 0
    2779:0 <tcolor line 16, col 32 to line 16, col 37 of module M>: 0
    2779:0 <color line 16, col 19 to line 16, col 23 of module M>: 0
    2773:0 <Init line 28, col 1 to line 28, col 4 of module M>: 192:192
    2775:0   line 29, col 17 to line 29, col 39 of module M: 1:24
    2221:0   |line 29, col 18 to line 29, col 27 of module M: 1
    2221:0   |line 29, col 32 to line 29, col 38 of module M: 1
    2775:0   line 30, col 16 to line 30, col 31 of module M: 8:192
    2221:0   |line 30, col 17 to line 30, col 21 of module M: 8
    2221:0   |line 30, col 26 to line 30, col 30 of module M: 8
    2221:0   line 31, col 6 to line 31, col 19 of module M: 64
    2221:0   line 32, col 6 to line 32, col 21 of module M: 192
    2772:0 <Next line 34, col 1 to line 34, col 4 of module M>: 0:36864
    2221:0   line 35, col 6 to line 35, col 40 of module M: 1536
    2775:0   |line 35, col 18 to line 35, col 40 of module M: 192:4608
    2221:0   ||line 35, col 19 to line 35, col 28 of module M: 192
    2221:0   ||line 35, col 33 to line 35, col 39 of module M: 192
    2221:0   line 36, col 6 to line 36, col 32 of module M: 12288
    2775:0   |line 36, col 17 to line 36, col 32 of module M: 1536:36864
    2221:0   ||line 36, col 18 to line 36, col 22 of module M: 1536
    2221:0   ||line 36, col 27 to line 36, col 31 of module M: 1536
    2221:0   line 37, col 6 to line 37, col 20 of module M: 36864
    2221:0   |line 37, col 16 to line 37, col 20 of module M: 12288
    2221:0   line 38, col 6 to line 38, col 22 of module M: 36864
    2202:0 End of statistics.
    2199:0 37056 states generated, 192 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 1.
    2268:0 The average outdegree of the complete state graph is 0 (minimum is 0, the maximum 0 and the 95th percentile is 0).
---*)
