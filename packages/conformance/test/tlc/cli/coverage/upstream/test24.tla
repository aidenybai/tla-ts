(*---
description: Ported from TLC's Test24, with -coverage.
source: tlatools/org.lamport.tlatools/test/tlc2/tool/suite/Test24.java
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
--------------- MODULE test24 -------------

(* Test of UNCHANGED *)

EXTENDS Naturals, TLC

VARIABLES x, y

Init == /\ x = [i \in 1..3 |-> i]
        /\ y = 1
Next == 

  \/ /\ UNCHANGED <<x, y>>
     /\ \A i \in 1..3 : (x[i])' = x[i]
     /\ Print("Test 1 OK", TRUE)

  \/ /\ UNCHANGED <<x, y>>
     /\ \A i \in 1..3 : UNCHANGED x[i]
     /\ Print("Test 2 OK", TRUE)

  \/ /\ UNCHANGED <<x, y>>
     /\ \A i \in 1..3 : UNCHANGED [a |-> x[i], b |-> x[i]+1]
     /\ Print("Test 3 OK", TRUE)

  \/ /\ UNCHANGED <<x, y>>
     /\ IF UNCHANGED \E i \in 1..3 : x[i]=3
          THEN Print("Test 4 OK", TRUE)
          ELSE Assert(FALSE, "Test 4 Failed")

  \/ /\ UNCHANGED <<x, y>>
     /\ IF UNCHANGED \A i \in 1..3 : x[i]=3
          THEN Print("Test 5 OK", TRUE)
          ELSE Assert(FALSE, "Test 5 Failed")

  \/ /\ UNCHANGED <<x, y>>
     /\ IF UNCHANGED CHOOSE i \in DOMAIN x : x[i] = 2
          THEN Print("Test 6 OK", TRUE)
          ELSE Assert(FALSE, "Test 6 Failed")

  \/ /\ UNCHANGED <<x, y>>
     /\ IF UNCHANGED {x[i] : i \in 1..2}
          THEN Print("Test 7 OK", TRUE)
          ELSE Assert(FALSE, "Test 7 Failed")

  \/ /\ UNCHANGED <<x, y>>
     /\ IF UNCHANGED {i \in 3..5 : \E j \in 1..3 : x[j]=i}
          THEN Print("Test 8 OK", TRUE)
          ELSE Assert(FALSE, "Test 8 Failed")

  \/ /\ UNCHANGED <<x, y>>
     /\ IF UNCHANGED DOMAIN x
          THEN Print("Test 9 OK", TRUE)
          ELSE Assert(FALSE, "Test 9 Failed")

  \/ /\ (y=1) /\ (y' = y+1)
     /\ UNCHANGED <<x>>
     /\ IF UNCHANGED {x}
          THEN Print("Test 10 OK", TRUE)
          ELSE Assert(FALSE, "Test 10 Failed")

  \/ /\ (y=1) /\ (y' = y+1)
     /\ UNCHANGED <<x>>
     /\ IF UNCHANGED {1, 2, y}
          THEN Print("Test 11 OK", TRUE)
          ELSE Assert(FALSE, "Test 11 Failed")

Inv == TRUE
==========================================================================


=============================================================================

(*--- recorded
all:
  exit: 0
  transcript: |-
    2149:3 The invariant Inv is a constant-level formula (i.e., it contains no variables, primes, or temporal operators) and evaluates to TRUE. To assert constant-level formulas in your spec, use ASSUME ConstInv. If you optionally want to give the assumption a name, write ASSUME YourAssumption == ConstInv instead. See https://explain.tlapl.us/assumptions-and-invariants for additional details.
    2190:0 Finished computing initial states: 1 distinct state generated at <date>.
    | "Test 1 OK"  TRUE
    | "Test 2 OK"  TRUE
    | "Test 3 OK"  TRUE
    | "Test 4 OK"  TRUE
    | "Test 5 OK"  TRUE
    | "Test 6 OK"  TRUE
    | "Test 7 OK"  TRUE
    | "Test 8 OK"  TRUE
    | "Test 9 OK"  TRUE
    | "Test 10 OK"  TRUE
    | "Test 11 OK"  TRUE
    | "Test 1 OK"  TRUE
    | "Test 2 OK"  TRUE
    | "Test 3 OK"  TRUE
    | "Test 4 OK"  TRUE
    | "Test 5 OK"  TRUE
    | "Test 6 OK"  TRUE
    | "Test 7 OK"  TRUE
    | "Test 8 OK"  TRUE
    | "Test 9 OK"  TRUE
    2193:0 Model checking completed. No error has been found.
      Estimates of the probability that TLC did not check all reachable states
      because two distinct states had the same fingerprint:
      calculated (optimistic):  val = 2.1E-18
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <x line 21, col 11 to line 21, col 11 of module test24>: 1
    2779:0 <y line 21, col 14 to line 21, col 14 of module test24>: 1
    2773:0 <Init line 23, col 1 to line 23, col 4 of module test24>: 1:1
    2775:0   line 23, col 16 to line 23, col 33 of module test24: 1:3
    2221:0   |line 23, col 32 to line 23, col 32 of module test24: 3
    2221:0   |line 23, col 23 to line 23, col 26 of module test24: 1
    2221:0   line 24, col 12 to line 24, col 16 of module test24: 1
    2772:0 <Next line 25, col 1 to line 25, col 4 of module test24 (27 6 29 32)>: 0:2
    2221:0   line 27, col 9 to line 27, col 26 of module test24: 2
    2221:0   line 28, col 9 to line 28, col 38 of module test24: 2
    2221:0   |line 28, col 25 to line 28, col 38 of module test24: 6
    2221:0   |line 28, col 18 to line 28, col 21 of module test24: 2
    2221:0   line 29, col 9 to line 29, col 32 of module test24: 2
    2772:0 <Next line 25, col 1 to line 25, col 4 of module test24 (31 6 33 32)>: 0:2
    2221:0   line 31, col 9 to line 31, col 26 of module test24: 2
    2221:0   line 32, col 9 to line 32, col 38 of module test24: 2
    2221:0   |line 32, col 25 to line 32, col 38 of module test24: 12
    2221:0   |line 32, col 18 to line 32, col 21 of module test24: 2
    2221:0   line 33, col 9 to line 33, col 32 of module test24: 2
    2772:0 <Next line 25, col 1 to line 25, col 4 of module test24 (35 6 37 32)>: 0:2
    2221:0   line 35, col 9 to line 35, col 26 of module test24: 2
    2221:0   line 36, col 9 to line 36, col 60 of module test24: 2
    2221:0   |line 36, col 25 to line 36, col 60 of module test24: 12
    2221:0   |line 36, col 18 to line 36, col 21 of module test24: 2
    2221:0   line 37, col 9 to line 37, col 32 of module test24: 2
    2772:0 <Next line 25, col 1 to line 25, col 4 of module test24 (39 6 42 45)>: 0:2
    2221:0   line 39, col 9 to line 39, col 26 of module test24: 2
    2221:0   line 40, col 9 to line 42, col 45 of module test24: 2
    2221:0   |line 40, col 12 to line 40, col 43 of module test24: 12
    2221:0   |line 41, col 16 to line 41, col 39 of module test24: 2
    2772:0 <Next line 25, col 1 to line 25, col 4 of module test24 (44 6 47 45)>: 0:2
    2221:0   line 44, col 9 to line 44, col 26 of module test24: 2
    2221:0   line 45, col 9 to line 47, col 45 of module test24: 2
    2221:0   |line 45, col 12 to line 45, col 43 of module test24: 4
    2221:0   |line 46, col 16 to line 46, col 39 of module test24: 2
    2772:0 <Next line 25, col 1 to line 25, col 4 of module test24 (49 6 52 45)>: 0:2
    2221:0   line 49, col 9 to line 49, col 26 of module test24: 2
    2221:0   line 50, col 9 to line 52, col 45 of module test24: 2
    2221:0   |line 50, col 12 to line 50, col 53 of module test24: 8
    2221:0   |line 51, col 16 to line 51, col 39 of module test24: 2
    2772:0 <Next line 25, col 1 to line 25, col 4 of module test24 (54 6 57 45)>: 0:2
    2221:0   line 54, col 9 to line 54, col 26 of module test24: 2
    2221:0   line 55, col 9 to line 57, col 45 of module test24: 2
    2221:0   |line 55, col 12 to line 55, col 40 of module test24: 8
    2221:0   |line 56, col 16 to line 56, col 39 of module test24: 2
    2772:0 <Next line 25, col 1 to line 25, col 4 of module test24 (59 6 62 45)>: 0:2
    2221:0   line 59, col 9 to line 59, col 26 of module test24: 2
    2221:0   line 60, col 9 to line 62, col 45 of module test24: 2
    2221:0   |line 60, col 12 to line 60, col 58 of module test24: 12
    2221:0   |line 61, col 16 to line 61, col 39 of module test24: 2
    2772:0 <Next line 25, col 1 to line 25, col 4 of module test24 (64 6 67 45)>: 0:2
    2221:0   line 64, col 9 to line 64, col 26 of module test24: 2
    2221:0   line 65, col 9 to line 67, col 45 of module test24: 2
    2221:0   |line 65, col 12 to line 65, col 29 of module test24: 4
    2221:0   |line 66, col 16 to line 66, col 39 of module test24: 2
    2772:0 <Next line 25, col 1 to line 25, col 4 of module test24 (69 6 73 46)>: 1:1
    2221:0   line 69, col 10 to line 69, col 12 of module test24: 3
    2221:0   |line 69, col 10 to line 69, col 10 of module test24: 2
    2221:0   line 69, col 19 to line 69, col 26 of module test24: 1
    2221:0   line 70, col 9 to line 70, col 23 of module test24: 1
    2221:0   line 71, col 9 to line 73, col 46 of module test24: 1
    2221:0   |line 71, col 12 to line 71, col 24 of module test24: 2
    2221:0   |line 72, col 16 to line 72, col 40 of module test24: 1
    2772:0 <Next line 25, col 1 to line 25, col 4 of module test24 (75 6 79 46)>: 0:1
    2221:0   line 75, col 10 to line 75, col 12 of module test24: 3
    2221:0   |line 75, col 10 to line 75, col 10 of module test24: 2
    2221:0   line 75, col 19 to line 75, col 26 of module test24: 1
    2221:0   line 76, col 9 to line 76, col 23 of module test24: 1
    2221:0   line 77, col 9 to line 79, col 46 of module test24: 1
    2221:0   |line 77, col 12 to line 77, col 30 of module test24: 2
    2221:0   |line 78, col 16 to line 78, col 40 of module test24: 1
    2202:0 End of statistics.
    2199:0 21 states generated, 2 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 2.
    2268:0 The average outdegree of the complete state graph is 1 (minimum is 0, the maximum 1 and the 95th percentile is 1).
---*)
