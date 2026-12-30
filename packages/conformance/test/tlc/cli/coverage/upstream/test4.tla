(*---
description: Ported from TLC's Test4, with -coverage.
source: tlatools/org.lamport.tlatools/test/tlc2/tool/suite/Test4.java
outcome: success
config: |
  INIT
  Init
  NEXT
  Next
  INVARIANT Inv
args:
  - -coverage
  - "9999"
---*)
--------------- MODULE test4 -------------

(* Test of fingerprinting of sets. *)

EXTENDS Naturals, TLC, Sequences

VARIABLE x, y, z, w

Type == 
  /\ x \in {{1, 2, 3}}
  /\ y \in {{"a", "b", "c"}}
  /\ z \in {[a : {1, 2, 3}, b : {1, 2, 3}, c : {1, 2, 3}]}
  /\ w \in {[{1, 2, 3} -> {1, 2, 3}]}


Init == 
  /\ Print("Should find only one distinct state", TRUE)
  /\ x = {1, 2, 3}
  /\ y = {"a", "b", "c"}
  /\ z = [a : {1, 2, 3}, b : {1, 2, 3}, c : {1, 2, 3}]
  /\ w = [{1, 2, 3} -> {1, 2, 3}]

Inv  == 
  /\ TRUE
  /\ x = {1, 2, 3}
  /\ y = {"a", "b", "c"}
  /\ z = [a : {1, 2, 3}, b : {1, 2, 3}, c : {1, 2, 3}]
  /\ w = [{1, 2, 3} -> {1, 2, 3}]


Next ==
  \/ /\ x' = {3, 3, 2, 1}
     /\ UNCHANGED <<y, z, w>>
     /\ Print("Test 1", TRUE)

  \/ /\ x' = 1..3
     /\ UNCHANGED <<y, z, w>>
     /\ Print("Test 2", TRUE)

  \/ /\ x' = {i \in {5, 4, 3, 3, 2, 2, 1} : i \leq 3}
     /\ UNCHANGED <<y, z, w>>
     /\ Print("Test 2", TRUE)

  \/ /\ x' = {i-3 : i \in 4..6}
     /\ UNCHANGED <<y, z, w>>
     /\ Print("Test 2", TRUE)

  \/ /\ x' = {i-3 : i \in {6, 6, 5, 4, 4, 5, 5}}
     /\ UNCHANGED <<y, z, w>>
     /\ Print("Test 2", TRUE)

  \/ /\ x' = { f[i] : i \in 1..3, f \in [{1,2,3} -> {1,2,3}] }
     /\ UNCHANGED <<y, z, w>>
     /\ Print("Test 3", TRUE)

  \/ /\ y' = DOMAIN [a |-> 1, b |-> 2, c |-> 3]
     /\ UNCHANGED <<x, z, w>>
     /\ Print("Test 4", TRUE)
  \/ /\ z' = [{"a", "b", "c"} -> {1, 2, 3}]
     /\ UNCHANGED <<y, x, w>>
     /\ Print("Test 5", TRUE)

  \/ /\ w' = [{3,1, 2} -> {1, 3, 2}]
     /\ UNCHANGED <<y, x, z>>
     /\ Print("Test 6", TRUE)

  \/ /\ w' = [{3,1, 3, 3, 3, 2} -> {2, 2, 1, 3, 2}]
     /\ UNCHANGED <<y, x, z>>
     /\ Print("Test 6", TRUE)


============================================

(*--- recorded
all:
  exit: 0
  transcript: |-
    | "Should find only one distinct state"  TRUE
    2190:0 Finished computing initial states: 1 distinct state generated at <date>.
    | "Test 1"  TRUE
    | "Test 2"  TRUE
    | "Test 2"  TRUE
    | "Test 2"  TRUE
    | "Test 2"  TRUE
    | "Test 3"  TRUE
    | "Test 4"  TRUE
    | "Test 5"  TRUE
    | "Test 6"  TRUE
    | "Test 6"  TRUE
    2193:0 Model checking completed. No error has been found.
      Estimates of the probability that TLC did not check all reachable states
      because two distinct states had the same fingerprint:
      calculated (optimistic):  val = 5.4E-19
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <w line 21, col 19 to line 21, col 19 of module test4>: 0
    2779:0 <x line 21, col 10 to line 21, col 10 of module test4>: 0
    2779:0 <y line 21, col 13 to line 21, col 13 of module test4>: 0
    2779:0 <z line 21, col 16 to line 21, col 16 of module test4>: 0
    2773:0 <Init line 30, col 1 to line 30, col 4 of module test4>: 1:1
    2221:0   line 31, col 6 to line 31, col 55 of module test4: 1
    2221:0   line 32, col 6 to line 32, col 18 of module test4: 1
    2221:0   line 33, col 6 to line 33, col 24 of module test4: 1
    2775:0   line 34, col 10 to line 34, col 54 of module test4: 1:108
    2775:0   |line 34, col 11 to line 34, col 23 of module test4: 1:4
    2775:0   |line 34, col 26 to line 34, col 38 of module test4: 1:13
    2775:0   |line 34, col 41 to line 34, col 53 of module test4: 1:37
    2221:0   line 35, col 6 to line 35, col 33 of module test4: 1
    2775:0   |line 35, col 10 to line 35, col 33 of module test4: 1:108
    2221:0   ||line 35, col 11 to line 35, col 19 of module test4: 1
    2775:0   ||line 35, col 24 to line 35, col 32 of module test4: 1:54
    2772:0 <Next line 45, col 1 to line 45, col 4 of module test4 (46 6 48 29)>: 0:1
    2221:0   line 46, col 9 to line 46, col 25 of module test4: 1
    2221:0   line 47, col 9 to line 47, col 29 of module test4: 1
    2221:0   line 48, col 9 to line 48, col 29 of module test4: 1
    2772:0 <Next line 45, col 1 to line 45, col 4 of module test4 (50 6 52 29)>: 0:1
    2221:0   line 50, col 9 to line 50, col 17 of module test4: 1
    2221:0   line 51, col 9 to line 51, col 29 of module test4: 1
    2221:0   line 52, col 9 to line 52, col 29 of module test4: 1
    2772:0 <Next line 45, col 1 to line 45, col 4 of module test4 (54 6 56 29)>: 0:1
    2221:0   line 54, col 9 to line 54, col 53 of module test4: 1
    2221:0   |line 54, col 14 to line 54, col 53 of module test4: 1
    2221:0   ||line 54, col 45 to line 54, col 52 of module test4: 5
    2775:0   ||line 54, col 21 to line 54, col 41 of module test4: 1:6
    2221:0   line 55, col 9 to line 55, col 29 of module test4: 1
    2221:0   line 56, col 9 to line 56, col 29 of module test4: 1
    2772:0 <Next line 45, col 1 to line 45, col 4 of module test4 (58 6 60 29)>: 0:1
    2221:0   line 58, col 9 to line 58, col 31 of module test4: 1
    2221:0   |line 58, col 14 to line 58, col 31 of module test4: 1
    2221:0   ||line 58, col 15 to line 58, col 17 of module test4: 3
    2221:0   ||line 58, col 27 to line 58, col 30 of module test4: 1
    2221:0   line 59, col 9 to line 59, col 29 of module test4: 1
    2221:0   line 60, col 9 to line 60, col 29 of module test4: 1
    2772:0 <Next line 45, col 1 to line 45, col 4 of module test4 (62 6 64 29)>: 0:1
    2221:0   line 62, col 9 to line 62, col 48 of module test4: 1
    2221:0   |line 62, col 14 to line 62, col 48 of module test4: 1
    2221:0   ||line 62, col 15 to line 62, col 17 of module test4: 3
    2775:0   ||line 62, col 27 to line 62, col 47 of module test4: 1:4
    2221:0   line 63, col 9 to line 63, col 29 of module test4: 1
    2221:0   line 64, col 9 to line 64, col 29 of module test4: 1
    2772:0 <Next line 45, col 1 to line 45, col 4 of module test4 (66 6 68 29)>: 0:1
    2221:0   line 66, col 9 to line 66, col 62 of module test4: 1
    2221:0   |line 66, col 14 to line 66, col 62 of module test4: 1
    2221:0   ||line 66, col 16 to line 66, col 19 of module test4: 81
    2221:0   ||line 66, col 29 to line 66, col 32 of module test4: 1
    2775:0   ||line 66, col 41 to line 66, col 60 of module test4: 1:136
    2221:0   |||line 66, col 42 to line 66, col 48 of module test4: 1
    2775:0   |||line 66, col 53 to line 66, col 59 of module test4: 1:54
    2221:0   line 67, col 9 to line 67, col 29 of module test4: 1
    2221:0   line 68, col 9 to line 68, col 29 of module test4: 1
    2772:0 <Next line 45, col 1 to line 45, col 4 of module test4 (70 6 72 29)>: 0:1
    2221:0   line 70, col 9 to line 70, col 47 of module test4: 1
    2221:0   line 71, col 9 to line 71, col 29 of module test4: 1
    2221:0   line 72, col 9 to line 72, col 29 of module test4: 1
    2772:0 <Next line 45, col 1 to line 45, col 4 of module test4 (73 6 75 29)>: 0:1
    2221:0   line 73, col 9 to line 73, col 43 of module test4: 1
    2775:0   |line 73, col 14 to line 73, col 43 of module test4: 1:108
    2221:0   ||line 73, col 15 to line 73, col 29 of module test4: 1
    2775:0   ||line 73, col 34 to line 73, col 42 of module test4: 1:54
    2221:0   line 74, col 9 to line 74, col 29 of module test4: 1
    2221:0   line 75, col 9 to line 75, col 29 of module test4: 1
    2772:0 <Next line 45, col 1 to line 45, col 4 of module test4 (77 6 79 29)>: 0:1
    2221:0   line 77, col 9 to line 77, col 36 of module test4: 1
    2775:0   |line 77, col 14 to line 77, col 36 of module test4: 1:108
    2221:0   ||line 77, col 15 to line 77, col 22 of module test4: 1
    2775:0   ||line 77, col 27 to line 77, col 35 of module test4: 1:54
    2221:0   line 78, col 9 to line 78, col 29 of module test4: 1
    2221:0   line 79, col 9 to line 79, col 29 of module test4: 1
    2772:0 <Next line 45, col 1 to line 45, col 4 of module test4 (81 6 83 29)>: 0:1
    2221:0   line 81, col 9 to line 81, col 51 of module test4: 1
    2775:0   |line 81, col 14 to line 81, col 51 of module test4: 1:108
    2221:0   ||line 81, col 15 to line 81, col 31 of module test4: 1
    2775:0   ||line 81, col 36 to line 81, col 50 of module test4: 1:54
    2221:0   line 82, col 9 to line 82, col 29 of module test4: 1
    2221:0   line 83, col 9 to line 83, col 29 of module test4: 1
    2774:0 <Inv line 37, col 1 to line 37, col 3 of module test4>
    2221:0   line 38, col 3 to line 42, col 33 of module test4: 1
    2202:0 End of statistics.
    2199:0 11 states generated, 1 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 1.
    2268:0 The average outdegree of the complete state graph is 0 (minimum is 0, the maximum 0 and the 95th percentile is 0).
---*)
