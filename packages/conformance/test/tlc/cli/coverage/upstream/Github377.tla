(*---
description: Ported from TLC's Github377CoverageTest.
source: tlatools/org.lamport.tlatools/test/tlc2/tool/coverage/Github377CoverageTest.java
outcome: success
config: |
  SPECIFICATION
  Spec
  INVARIANT
  1Inv
  1InvNonRec
  2Inv
  2aInv
  2bInv
  3aInv
  3bInv
  4Inv
args:
  - -coverage
  - "9999"
  - -deadlock
---*)
---- MODULE Github377 ----
EXTENDS Integers
VARIABLES x

Spec == x = TRUE /\ [][UNCHANGED x]_x

--------------

1Inv ==
 LET recfcn[ i \in {1,2,3} ] == IF i = 1 THEN x = TRUE ELSE recfcn[1]
 IN recfcn[1]

--------------

1InvNonRec ==
 LET recfcn[ i \in {1,2,3} ] == x = TRUE
 IN recfcn[1]

--------------

2Inv ==
  LET outer ==
      LET innerA[ i \in {1} ] == IF i = 1 THEN x = TRUE ELSE innerA[i]
          innerB[ i \in {1} ] == innerA[i] 
      IN innerB[1] /\ 42 = 31 + 11 /\ innerA[1]
  IN  outer

2aInv ==
  LET outer ==
      LET innerA[ i \in {1} ] == IF i = 1 THEN x = TRUE ELSE innerA[i]
          innerB[ i \in {1} ] == innerA[i]
      IN /\ innerA[1]
         /\ innerB[1] 
  IN  outer
  
2bInv ==
  LET outer ==
      LET innerA[ i \in {1} ] == IF i = 1 THEN x = TRUE ELSE innerA[i]
          innerB[ i \in {1} ] == innerA[i]
      IN innerA[1] /\ innerB[1]
  IN  outer
--------------

3aInv ==
  LET outer ==
      LET innerA[ i \in {1} ] == IF i = 1 THEN x = TRUE ELSE innerA[i]
          innerB[ i \in {1} ] == innerA[1]
      IN /\ LET foo(i) == innerA[i]
            IN foo(1)
         /\ innerB[1] 
  IN  outer

--------------

3bInv ==
  LET outer ==
      LET innerA[ i \in {1} ] == IF i = 1 THEN x = TRUE ELSE innerA[i]
          innerB[ i \in {1} ] == innerA[1]
      IN LET foo(i) == innerA[i]
         IN foo(1) /\ innerB[1] 
  IN  outer
  

--------------

4Inv ==
  LET outer ==
      LET inner[ i \in {1} ] ==
          LET innerst[ j \in {1} ] == x = TRUE
          IN  innerst[1]
      IN  inner[1]
  IN  outer
  
====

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
    2779:0 <x line 24, col 11 to line 24, col 11 of module Github377>: 0
    2773:0 <Action line 26, col 9 to line 26, col 16 of module Github377>: 1:1
    2221:0   line 26, col 9 to line 26, col 16 of module Github377: 1
    2772:0 <Action line 26, col 24 to line 26, col 34 of module Github377>: 0:1
    2221:0   line 26, col 24 to line 26, col 34 of module Github377: 1
    2774:0 <1Inv line 30, col 1 to line 30, col 4 of module Github377>
    2221:0   line 31, col 6 to line 31, col 69 of module Github377: 1
    2221:0   line 32, col 5 to line 32, col 13 of module Github377: 1
    2774:0 <1InvNonRec line 36, col 1 to line 36, col 10 of module Github377>
    2221:0   line 37, col 6 to line 37, col 40 of module Github377: 1
    2221:0   line 38, col 5 to line 38, col 13 of module Github377: 1
    2774:0 <2Inv line 42, col 1 to line 42, col 4 of module Github377>
    2221:0   line 46, col 10 to line 46, col 47 of module Github377: 1
    2221:0   |line 46, col 10 to line 46, col 34 of module Github377: 1
    2221:0   |line 46, col 39 to line 46, col 47 of module Github377: 1
    2221:0   ||line 46, col 39 to line 46, col 44 of module Github377: 1
    2221:0   |||line 44, col 11 to line 44, col 70 of module Github377: 1
    2221:0   ||||line 44, col 34 to line 44, col 70 of module Github377: 2
    2221:0   ||||line 44, col 25 to line 44, col 27 of module Github377: 1
    2221:0   line 47, col 7 to line 47, col 11 of module Github377: 1
    2774:0 <2aInv line 49, col 1 to line 49, col 5 of module Github377>
    2221:0   line 53, col 10 to line 54, col 21 of module Github377: 1
    2221:0   |line 53, col 13 to line 53, col 21 of module Github377: 1
    2221:0   |line 54, col 13 to line 54, col 21 of module Github377: 1
    2221:0   ||line 54, col 13 to line 54, col 18 of module Github377: 1
    2221:0   |||line 52, col 11 to line 52, col 42 of module Github377: 1
    2221:0   ||||line 52, col 34 to line 52, col 42 of module Github377: 1
    2221:0   |||||line 52, col 34 to line 52, col 39 of module Github377: 1
    2221:0   ||||||line 51, col 11 to line 51, col 70 of module Github377: 1
    2221:0   |||||||line 51, col 34 to line 51, col 70 of module Github377: 2
    2221:0   |||||||line 51, col 25 to line 51, col 27 of module Github377: 1
    2221:0   |||||line 52, col 41 to line 52, col 41 of module Github377: 1
    2221:0   ||||line 52, col 25 to line 52, col 27 of module Github377: 1
    2221:0   line 55, col 7 to line 55, col 11 of module Github377: 1
    2774:0 <2bInv line 57, col 1 to line 57, col 5 of module Github377>
    2221:0   line 61, col 10 to line 61, col 31 of module Github377: 1
    2221:0   |line 61, col 10 to line 61, col 18 of module Github377: 1
    2221:0   |line 61, col 23 to line 61, col 31 of module Github377: 1
    2221:0   ||line 61, col 23 to line 61, col 28 of module Github377: 1
    2221:0   |||line 60, col 11 to line 60, col 42 of module Github377: 1
    2221:0   ||||line 60, col 34 to line 60, col 42 of module Github377: 1
    2221:0   |||||line 60, col 34 to line 60, col 39 of module Github377: 1
    2221:0   ||||||line 59, col 11 to line 59, col 70 of module Github377: 1
    2221:0   |||||||line 59, col 34 to line 59, col 70 of module Github377: 2
    2221:0   |||||||line 59, col 25 to line 59, col 27 of module Github377: 1
    2221:0   |||||line 60, col 41 to line 60, col 41 of module Github377: 1
    2221:0   ||||line 60, col 25 to line 60, col 27 of module Github377: 1
    2221:0   line 62, col 7 to line 62, col 11 of module Github377: 1
    2774:0 <3aInv line 65, col 1 to line 65, col 5 of module Github377>
    2221:0   line 69, col 10 to line 71, col 21 of module Github377: 1
    2221:0   |line 70, col 16 to line 70, col 21 of module Github377: 1
    2221:0   |line 71, col 13 to line 71, col 21 of module Github377: 1
    2221:0   ||line 71, col 13 to line 71, col 18 of module Github377: 1
    2221:0   |||line 68, col 11 to line 68, col 42 of module Github377: 1
    2221:0   ||||line 68, col 34 to line 68, col 42 of module Github377: 1
    2221:0   |||||line 68, col 34 to line 68, col 39 of module Github377: 1
    2221:0   ||||||line 67, col 11 to line 67, col 70 of module Github377: 1
    2221:0   |||||||line 67, col 34 to line 67, col 70 of module Github377: 2
    2221:0   |||||||line 67, col 25 to line 67, col 27 of module Github377: 1
    2221:0   ||||line 68, col 25 to line 68, col 27 of module Github377: 1
    2221:0   line 72, col 7 to line 72, col 11 of module Github377: 1
    2774:0 <3bInv line 76, col 1 to line 76, col 5 of module Github377>
    2221:0   line 79, col 11 to line 79, col 42 of module Github377: 1
    2221:0   line 78, col 11 to line 78, col 70 of module Github377: 1
    2221:0   |line 78, col 34 to line 78, col 70 of module Github377: 2
    2221:0   |line 78, col 25 to line 78, col 27 of module Github377: 1
    2221:0   line 81, col 13 to line 81, col 31 of module Github377: 1
    2221:0   line 82, col 7 to line 82, col 11 of module Github377: 1
    2774:0 <4Inv line 87, col 1 to line 87, col 4 of module Github377>
    2221:0   line 92, col 11 to line 92, col 18 of module Github377: 1
    2221:0   line 93, col 7 to line 93, col 11 of module Github377: 1
    2202:0 End of statistics.
    2199:0 2 states generated, 1 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 1.
    2268:0 The average outdegree of the complete state graph is 0 (minimum is 0, the maximum 0 and the 95th percentile is 0).
---*)
