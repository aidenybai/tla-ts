(*---
description: Ported from TLC's CoverageStatisticsTest.
source: tlatools/org.lamport.tlatools/test/tlc2/tool/coverage/CoverageStatisticsTest.java
outcome: success
config: |
  CONSTRAINT
  Constraint
  SPECIFICATION
  Spec
args:
  - -coverage
  - "9999"
  - -deadlock
---*)
---------------------------- MODULE CoverageStatistics ----------------------------
EXTENDS Naturals, FiniteSets
VARIABLES x,y

c == x
d == y

vars == <<x,y>>

a == x'

Init == /\ x \in 1..3
        /\ y = 0

A == /\ c \in Nat
     /\ y \in Nat
     /\ a = x + 1
     /\ UNCHANGED d \* 18 should be covered (6 should be omitted)

B == /\ x \in Nat
     /\ UNCHANGED <<x,d>> \* 21 and 6 should be covered (6 should actually be omitted)

B2 == /\ x \in Nat
     /\ UNCHANGED vars \* 21 and 6 should be covered (6 should actually be omitted)
     
C == /\ x = 42
     /\ c' = TRUE
     /\ y' = FALSE

U1 == x < 0 /\ UNCHANGED vars \* vars should be reported as uncovered instead of x and y on line 8

U2 == x < 0 /\ UNCHANGED <<x,y>> \* col 28 & 30 

U3 == x < 0 /\ UNCHANGED x /\ UNCHANGED y \* col 26 & 41

U4 == x < 0 /\ UNCHANGED x /\ UNCHANGED d (* d itself instead of y is marked uncovered *)

UC1 == x \in Nat /\ UNCHANGED <<x,y>>

UC2 == x \in Nat /\ UNCHANGED x /\ UNCHANGED y

UC3 == x \in Nat /\ UNCHANGED vars \* Do not mark vars on line 8 as covered

Next == A \/ B \/ C \/ U1 \/ U2 \/ U3 \/ U4 \/ UC1 \/ UC2 \/ UC3

Spec == Init /\ [][Next]_vars

Constraint == x < 20

=============================================================================

(*--- recorded
all:
  exit: 0
  transcript: |-
    2269:0 Computed 2 initial states...
    2190:0 Finished computing initial states: 3 distinct states generated at <date>.
    2193:0 Model checking completed. No error has been found.
      Estimates of the probability that TLC did not check all reachable states
      because two distinct states had the same fingerprint:
      calculated (optimistic):  val = 8.1E-17
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <x line 17, col 11 to line 17, col 11 of module CoverageStatistics>: 16
    2779:0 <y line 17, col 13 to line 17, col 13 of module CoverageStatistics>: 1
    2773:0 <Init line 26, col 1 to line 26, col 4 of module CoverageStatistics>: 3:3
    2221:0   line 26, col 12 to line 26, col 21 of module CoverageStatistics: 1
    2221:0   line 27, col 12 to line 27, col 16 of module CoverageStatistics: 3
    2772:0 <A line 29, col 1 to line 29, col 1 of module CoverageStatistics>: 16:19
    2221:0   line 29, col 9 to line 29, col 17 of module CoverageStatistics: 38
    2221:0   |line 29, col 9 to line 29, col 9 of module CoverageStatistics: 19
    2221:0   |line 29, col 15 to line 29, col 17 of module CoverageStatistics: 19
    2221:0   line 30, col 9 to line 30, col 17 of module CoverageStatistics: 38
    2221:0   |line 30, col 9 to line 30, col 9 of module CoverageStatistics: 19
    2221:0   |line 30, col 15 to line 30, col 17 of module CoverageStatistics: 19
    2221:0   line 31, col 9 to line 31, col 17 of module CoverageStatistics: 19
    2221:0   line 32, col 9 to line 32, col 19 of module CoverageStatistics: 19
    2772:0 <B line 34, col 1 to line 34, col 1 of module CoverageStatistics>: 0:19
    2221:0   line 34, col 9 to line 34, col 17 of module CoverageStatistics: 38
    2221:0   |line 34, col 9 to line 34, col 9 of module CoverageStatistics: 19
    2221:0   |line 34, col 15 to line 34, col 17 of module CoverageStatistics: 19
    2221:0   line 35, col 9 to line 35, col 25 of module CoverageStatistics: 19
    2772:0 <C line 40, col 1 to line 40, col 1 of module CoverageStatistics>: 0:0
    2221:0   line 40, col 9 to line 40, col 14 of module CoverageStatistics: 19
    2221:0   line 41, col 9 to line 41, col 17 of module CoverageStatistics: 0
    2221:0   line 42, col 9 to line 42, col 18 of module CoverageStatistics: 0
    2772:0 <U1 line 44, col 1 to line 44, col 2 of module CoverageStatistics>: 0:0
    2221:0   line 44, col 7 to line 44, col 11 of module CoverageStatistics: 19
    2221:0   line 44, col 16 to line 44, col 29 of module CoverageStatistics: 0
    2772:0 <U2 line 46, col 1 to line 46, col 2 of module CoverageStatistics>: 0:0
    2221:0   line 46, col 7 to line 46, col 11 of module CoverageStatistics: 19
    2221:0   line 46, col 16 to line 46, col 32 of module CoverageStatistics: 0
    2772:0 <U3 line 48, col 1 to line 48, col 2 of module CoverageStatistics>: 0:0
    2221:0   line 48, col 7 to line 48, col 11 of module CoverageStatistics: 19
    2221:0   line 48, col 16 to line 48, col 26 of module CoverageStatistics: 0
    2221:0   line 48, col 31 to line 48, col 41 of module CoverageStatistics: 0
    2772:0 <U4 line 50, col 1 to line 50, col 2 of module CoverageStatistics>: 0:0
    2221:0   line 50, col 7 to line 50, col 11 of module CoverageStatistics: 19
    2221:0   line 50, col 16 to line 50, col 26 of module CoverageStatistics: 0
    2221:0   line 50, col 31 to line 50, col 41 of module CoverageStatistics: 0
    2772:0 <UC1 line 52, col 1 to line 52, col 3 of module CoverageStatistics>: 0:19
    2221:0   line 52, col 8 to line 52, col 16 of module CoverageStatistics: 38
    2221:0   |line 52, col 8 to line 52, col 8 of module CoverageStatistics: 19
    2221:0   |line 52, col 14 to line 52, col 16 of module CoverageStatistics: 19
    2221:0   line 52, col 21 to line 52, col 37 of module CoverageStatistics: 19
    2772:0 <UC2 line 54, col 1 to line 54, col 3 of module CoverageStatistics>: 0:19
    2221:0   line 54, col 8 to line 54, col 16 of module CoverageStatistics: 38
    2221:0   |line 54, col 8 to line 54, col 8 of module CoverageStatistics: 19
    2221:0   |line 54, col 14 to line 54, col 16 of module CoverageStatistics: 19
    2221:0   line 54, col 21 to line 54, col 31 of module CoverageStatistics: 19
    2221:0   line 54, col 36 to line 54, col 46 of module CoverageStatistics: 19
    2772:0 <UC3 line 56, col 1 to line 56, col 3 of module CoverageStatistics>: 0:19
    2221:0   line 56, col 8 to line 56, col 16 of module CoverageStatistics: 38
    2221:0   |line 56, col 8 to line 56, col 8 of module CoverageStatistics: 19
    2221:0   |line 56, col 14 to line 56, col 16 of module CoverageStatistics: 19
    2221:0   line 56, col 21 to line 56, col 34 of module CoverageStatistics: 19
    2778:0 <Constraint line 62, col 1 to line 62, col 10 of module CoverageStatistics>: 97:98
    2221:0   line 62, col 15 to line 62, col 20 of module CoverageStatistics: 98
    2202:0 End of statistics.
    2199:0 98 states generated, 19 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 17.
    2268:0 The average outdegree of the complete state graph is 1 (minimum is 0, the maximum 1 and the 95th percentile is 1).
---*)
