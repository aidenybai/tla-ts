(*---
description: Ported from TLC's HCoverageTest.
source: tlatools/org.lamport.tlatools/test/tlc2/tool/coverage/HCoverageTest.java
outcome: success
config: |
  SPECIFICATION
  Spec
args:
  - -coverage
  - "9999"
  - -deadlock
---*)
------------------------------ MODULE H ------------------------------
EXTENDS Naturals
VARIABLES x

MyNat == 0..30

TypeOK == x \in MyNat

Init == x = 0

A == x' = 23

BandC == \/ /\ x \in MyNat
            /\ x' \in 23..25
         \/ /\ x < 25
            /\ x' = 26

DandE == (x = 23 /\ x' = 42) \/ (x = 123 /\ x' = 4711)

Next == A \/ BandC \/ DandE

Inv == /\ TypeOK
       /\ x = 0

Spec == Inv /\ [][Next]_x

============

(*--- recorded
all:
  exit: 0
  transcript: |-
    2190:0 Finished computing initial states: 1 distinct state generated at <date>.
    2193:0 Model checking completed. No error has been found.
      Estimates of the probability that TLC did not check all reachable states
      because two distinct states had the same fingerprint:
      calculated (optimistic):  val = 6.5E-18
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <x line 15, col 11 to line 15, col 11 of module H>: 5
    2773:0 <Inv line 34, col 1 to line 34, col 3 of module H>: 1:31
    2221:0   line 34, col 11 to line 34, col 16 of module H: 1
    2221:0   line 35, col 11 to line 35, col 15 of module H: 31
    2772:0 <A line 23, col 1 to line 23, col 1 of module H>: 1:6
    2221:0   line 23, col 6 to line 23, col 12 of module H: 6
    2772:0 <BandC line 25, col 1 to line 25, col 5 of module H (25 13 26 28)>: 2:15
    2221:0   line 25, col 16 to line 25, col 26 of module H: 11
    2221:0   |line 25, col 16 to line 25, col 16 of module H: 6
    2221:0   |line 25, col 22 to line 25, col 26 of module H: 6
    2221:0   line 26, col 16 to line 26, col 28 of module H: 15
    2221:0   |line 26, col 23 to line 26, col 28 of module H: 5
    2772:0 <BandC line 25, col 1 to line 25, col 5 of module H (27 13 28 22)>: 1:3
    2221:0   line 27, col 16 to line 27, col 21 of module H: 3
    2221:0   |line 27, col 16 to line 27, col 16 of module H: 6
    2221:0   line 28, col 16 to line 28, col 22 of module H: 3
    2772:0 <DandE line 30, col 1 to line 30, col 5 of module H (30 11 30 27)>: 1:1
    2221:0   line 30, col 11 to line 30, col 16 of module H: 7
    2221:0   |line 30, col 11 to line 30, col 11 of module H: 6
    2221:0   line 30, col 21 to line 30, col 27 of module H: 1
    2772:0 <DandE line 30, col 1 to line 30, col 5 of module H (30 34 30 53)>: 0:0
    2221:0   line 30, col 34 to line 30, col 40 of module H: 6
    2221:0   line 30, col 45 to line 30, col 53 of module H: 0
    2202:0 End of statistics.
    2199:0 26 states generated, 6 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 3.
    2268:0 The average outdegree of the complete state graph is 1 (minimum is 0, the maximum 4 and the 95th percentile is 4).
---*)
