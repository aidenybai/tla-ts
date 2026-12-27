(*---
description: Ported from TLC's Test18, with -coverage.
source: tlatools/org.lamport.tlatools/test/tlc2/tool/suite/Test18.java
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
--------------- MODULE test18 -------------

(* Test of fingerprinting. *)

EXTENDS TLC, Naturals, Sequences

VARIABLE x, y, z, w, u

f == [i \in {1,2}, j \in {3,4} |-> i+j]
g == [p \in {1,2} \X {3,4} |-> p[1] + p[2]]
m == [i \in {3,4} |-> <<i, 7>>]

Init == /\ Print("There should be only one distinct state", TRUE)
        /\ x = [a |-> 1, b |-> 2]
        /\ y = <<3, 4>>
        /\ z = {1, 2, 3}
        /\ w = f
        /\ u = [m EXCEPT ![4] = <<4, 8>>]
        /\ IF y # [i \in {1, 2} |-> IF i = 1 THEN 3 ELSE 4]
             THEN Print("Error in comparing seq and fcn", TRUE)
             ELSE TRUE
        

Inv == /\ TRUE

Next == 
  \/ UNCHANGED <<x, y, z, w, u>>

  \/ /\ x' = [i \in {"a", "b"} |-> IF i = "a" THEN 1 ELSE 2]
     /\ UNCHANGED <<y, z, w, u>>

  \/ /\ y' = [i \in {1, 2} |-> IF i = 1 THEN 3 ELSE 4]
     /\ UNCHANGED <<x, z, w, u>>

  \/ /\ y' = <<3>> \o <<4>>
     /\ UNCHANGED <<x, z, w, u>>  

  \/ /\ y' = [y EXCEPT ![2]=4]
     /\ UNCHANGED <<x, z, w, u>>

  \/ /\ y' = [<<3, 7>> EXCEPT ![2]=4]
     /\ UNCHANGED <<x, z, w, u>>

  \/ /\ y' = <<3>> \o <<4>>
     /\ UNCHANGED <<x, z, w, u>>

  \/ /\ z' = {3, 3, 2, 2, 1}
     /\ UNCHANGED <<x, y, w, u>>

  \/ /\ z' = 1..3
     /\ UNCHANGED <<x, y, w, u>>

  \/ /\ z' = {i - 3 : i \in {4, 5, 6, 4, 5}}
     /\ UNCHANGED <<x, y, w, u>>

  \/ /\ z' = DOMAIN <<"a", "b", 4>>
     /\ UNCHANGED <<x, y, w, u>>

  \/ /\ w' = g
     /\ UNCHANGED <<x, y, z, u>>

  \/ /\ u' = [m EXCEPT ![4][2] = @+1]
     /\ UNCHANGED <<x, y, z, w>>         
=========================================

(*--- recorded
all:
  exit: 0
  transcript: |-
    2149:3 The invariant Inv is a constant-level formula (i.e., it contains no variables, primes, or temporal operators) and evaluates to TRUE. To assert constant-level formulas in your spec, use ASSUME ConstInv. If you optionally want to give the assumption a name, write ASSUME YourAssumption == ConstInv instead. See https://explain.tlapl.us/assumptions-and-invariants for additional details.
    | "There should be only one distinct state"  TRUE
    2190:0 Finished computing initial states: 1 distinct state generated at <date>.
    2193:0 Model checking completed. No error has been found.
      Estimates of the probability that TLC did not check all reachable states
      because two distinct states had the same fingerprint:
      calculated (optimistic):  val = 7.0E-19
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <u line 21, col 22 to line 21, col 22 of module test18>: 0
    2779:0 <w line 21, col 19 to line 21, col 19 of module test18>: 0
    2779:0 <x line 21, col 10 to line 21, col 10 of module test18>: 0
    2779:0 <y line 21, col 13 to line 21, col 13 of module test18>: 0
    2779:0 <z line 21, col 16 to line 21, col 16 of module test18>: 0
    2773:0 <Init line 27, col 1 to line 27, col 4 of module test18>: 1:1
    2221:0   line 27, col 12 to line 27, col 65 of module test18: 1
    2221:0   line 28, col 12 to line 28, col 33 of module test18: 1
    2221:0   line 29, col 12 to line 29, col 23 of module test18: 1
    2221:0   line 30, col 12 to line 30, col 24 of module test18: 1
    2221:0   line 31, col 12 to line 31, col 16 of module test18: 1
    2221:0   line 32, col 12 to line 32, col 41 of module test18: 1
    2221:0   line 33, col 12 to line 35, col 22 of module test18: 1
    2221:0   |line 33, col 15 to line 33, col 59 of module test18: 1
    2221:0   ||line 33, col 15 to line 33, col 15 of module test18: 1
    2775:0   ||line 33, col 19 to line 33, col 59 of module test18: 1:4
    2221:0   |||line 33, col 37 to line 33, col 58 of module test18: 2
    2775:0   |||line 33, col 26 to line 33, col 31 of module test18: 1:3
    2221:0   |line 35, col 19 to line 35, col 22 of module test18: 1
    2772:0 <Next line 40, col 1 to line 40, col 4 of module test18 (41 6 41 32)>: 0:1
    2221:0   line 41, col 6 to line 41, col 32 of module test18: 1
    2772:0 <Next line 40, col 1 to line 40, col 4 of module test18 (43 6 44 32)>: 0:1
    2221:0   line 43, col 9 to line 43, col 60 of module test18: 1
    2775:0   |line 43, col 14 to line 43, col 60 of module test18: 1:2
    2221:0   ||line 43, col 36 to line 43, col 59 of module test18: 2
    2775:0   ||line 43, col 21 to line 43, col 30 of module test18: 1:3
    2221:0   line 44, col 9 to line 44, col 32 of module test18: 1
    2772:0 <Next line 40, col 1 to line 40, col 4 of module test18 (46 6 47 32)>: 0:1
    2221:0   line 46, col 9 to line 46, col 54 of module test18: 1
    2775:0   |line 46, col 14 to line 46, col 54 of module test18: 1:2
    2221:0   ||line 46, col 32 to line 46, col 53 of module test18: 2
    2775:0   ||line 46, col 21 to line 46, col 26 of module test18: 1:3
    2221:0   line 47, col 9 to line 47, col 32 of module test18: 1
    2772:0 <Next line 40, col 1 to line 40, col 4 of module test18 (49 6 50 32)>: 0:1
    2221:0   line 49, col 9 to line 49, col 27 of module test18: 1
    2221:0   line 50, col 9 to line 50, col 32 of module test18: 1
    2772:0 <Next line 40, col 1 to line 40, col 4 of module test18 (52 6 53 32)>: 0:1
    2221:0   line 52, col 9 to line 52, col 30 of module test18: 1
    2221:0   line 53, col 9 to line 53, col 32 of module test18: 1
    2772:0 <Next line 40, col 1 to line 40, col 4 of module test18 (55 6 56 32)>: 0:1
    2221:0   line 55, col 9 to line 55, col 37 of module test18: 1
    2221:0   line 56, col 9 to line 56, col 32 of module test18: 1
    2772:0 <Next line 40, col 1 to line 40, col 4 of module test18 (58 6 59 32)>: 0:1
    2221:0   line 58, col 9 to line 58, col 27 of module test18: 1
    2221:0   line 59, col 9 to line 59, col 32 of module test18: 1
    2772:0 <Next line 40, col 1 to line 40, col 4 of module test18 (61 6 62 32)>: 0:1
    2221:0   line 61, col 9 to line 61, col 28 of module test18: 1
    2221:0   line 62, col 9 to line 62, col 32 of module test18: 1
    2772:0 <Next line 40, col 1 to line 40, col 4 of module test18 (64 6 65 32)>: 0:1
    2221:0   line 64, col 9 to line 64, col 17 of module test18: 1
    2221:0   line 65, col 9 to line 65, col 32 of module test18: 1
    2772:0 <Next line 40, col 1 to line 40, col 4 of module test18 (67 6 68 32)>: 0:1
    2221:0   line 67, col 9 to line 67, col 44 of module test18: 1
    2221:0   |line 67, col 14 to line 67, col 44 of module test18: 1
    2221:0   ||line 67, col 15 to line 67, col 19 of module test18: 3
    2775:0   ||line 67, col 29 to line 67, col 43 of module test18: 1:4
    2221:0   line 68, col 9 to line 68, col 32 of module test18: 1
    2772:0 <Next line 40, col 1 to line 40, col 4 of module test18 (70 6 71 32)>: 0:1
    2221:0   line 70, col 9 to line 70, col 35 of module test18: 1
    2221:0   line 71, col 9 to line 71, col 32 of module test18: 1
    2772:0 <Next line 40, col 1 to line 40, col 4 of module test18 (73 6 74 32)>: 0:1
    2221:0   line 73, col 9 to line 73, col 14 of module test18: 1
    2221:0   line 74, col 9 to line 74, col 32 of module test18: 1
    2772:0 <Next line 40, col 1 to line 40, col 4 of module test18 (76 6 77 32)>: 0:1
    2221:0   line 76, col 9 to line 76, col 37 of module test18: 1
    2221:0   line 77, col 9 to line 77, col 32 of module test18: 1
    2202:0 End of statistics.
    2199:0 14 states generated, 1 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 1.
    2268:0 The average outdegree of the complete state graph is 0 (minimum is 0, the maximum 0 and the 95th percentile is 0).
---*)
