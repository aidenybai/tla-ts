(*---
description: Ported from TLC's CCoverageTest.
source: tlatools/org.lamport.tlatools/test/tlc2/tool/coverage/CCoverageTest.java
outcome: success
config: |
  SPECIFICATION Spec
  CONSTRAINT Constraint
  INVARIANT Inv
  INVARIANT Inv2
args:
  - -coverage
  - "9999"
  - -deadlock
---*)
---------------------------- MODULE C ----------------------------
EXTENDS Naturals, FiniteSets
VARIABLES x,y

c == x
d == y

vars == <<x,y>>

a == x'

Op(S) == \A e \in SUBSET S : Cardinality(e) >= 0

Init == /\ x \in 1..3
        /\ y = 0

A == /\ c \in Nat
     /\ y \in Nat
     /\ a = x + 1
     /\ UNCHANGED y

B == /\ x \in Nat
     /\ Op(1..5)
     /\ UNCHANGED <<x,d>>

C == /\ x = 42
     /\ c' = TRUE
     /\ y' = FALSE

D == x' \in 0..x /\ UNCHANGED y

U1 == x < 0 /\ UNCHANGED vars

U2 == x < 0 /\ UNCHANGED <<x,y>>

U3 == x < 0 /\ UNCHANGED x /\ UNCHANGED y

Next == A \/ B \/ C \/ D \/ U1 \/ U2 \/ U3

Spec == Init /\ [][Next]_vars

Constraint == x < 20

(* Coverage/Cost statistics for Invariants too. *)

expensive(N) == \A e \in SUBSET (1..N) : \A f \in e : f \in 1..N 

Inv == /\ x \in Nat
       /\ y \in Nat
       /\ expensive(8)
       /\ LET frob == TRUE  
          IN /\ frob = TRUE
             /\ \A i \in 1..5: i \in Nat 
             /\ 42 \in Nat

Inv2 == /\ x \in Nat
        /\ y \in Nat
        /\ expensive(9)
        /\ LET frob == TRUE
           IN /\ frob = TRUE
             /\ \A i \in 1..5: i \in Nat 
              /\ 42 \in Nat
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
      calculated (optimistic):  val = 2.5E-16
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <x line 17, col 11 to line 17, col 11 of module C>: 17
    2779:0 <y line 17, col 13 to line 17, col 13 of module C>: 1
    2773:0 <Init line 28, col 1 to line 28, col 4 of module C>: 3:3
    2221:0   line 28, col 12 to line 28, col 21 of module C: 1
    2221:0   line 29, col 12 to line 29, col 16 of module C: 3
    2772:0 <A line 31, col 1 to line 31, col 1 of module C>: 16:20
    2221:0   line 31, col 9 to line 31, col 17 of module C: 40
    2221:0   |line 31, col 9 to line 31, col 9 of module C: 20
    2221:0   |line 31, col 15 to line 31, col 17 of module C: 20
    2221:0   line 32, col 9 to line 32, col 17 of module C: 40
    2221:0   |line 32, col 9 to line 32, col 9 of module C: 20
    2221:0   |line 32, col 15 to line 32, col 17 of module C: 20
    2221:0   line 33, col 9 to line 33, col 17 of module C: 20
    2221:0   line 34, col 9 to line 34, col 19 of module C: 20
    2772:0 <B line 36, col 1 to line 36, col 1 of module C>: 0:20
    2221:0   line 36, col 9 to line 36, col 17 of module C: 40
    2221:0   |line 36, col 9 to line 36, col 9 of module C: 20
    2221:0   |line 36, col 15 to line 36, col 17 of module C: 20
    2221:0   line 26, col 30 to line 26, col 48 of module C: 640
    2221:0   line 26, col 19 to line 26, col 26 of module C: 20
    2221:0   line 37, col 12 to line 37, col 15 of module C: 20
    2221:0   line 38, col 9 to line 38, col 25 of module C: 20
    2772:0 <C line 40, col 1 to line 40, col 1 of module C>: 0:0
    2221:0   line 40, col 9 to line 40, col 14 of module C: 20
    2221:0   line 41, col 9 to line 41, col 17 of module C: 0
    2221:0   line 42, col 9 to line 42, col 18 of module C: 0
    2772:0 <D line 44, col 1 to line 44, col 1 of module C>: 1:210
    2221:0   line 44, col 6 to line 44, col 16 of module C: 210
    2221:0   |line 44, col 13 to line 44, col 16 of module C: 20
    2221:0   line 44, col 21 to line 44, col 31 of module C: 210
    2772:0 <U1 line 46, col 1 to line 46, col 2 of module C>: 0:0
    2221:0   line 46, col 7 to line 46, col 11 of module C: 20
    2221:0   line 46, col 16 to line 46, col 29 of module C: 0
    2772:0 <U2 line 48, col 1 to line 48, col 2 of module C>: 0:0
    2221:0   line 48, col 7 to line 48, col 11 of module C: 20
    2221:0   line 48, col 16 to line 48, col 32 of module C: 0
    2772:0 <U3 line 50, col 1 to line 50, col 2 of module C>: 0:0
    2221:0   line 50, col 7 to line 50, col 11 of module C: 20
    2221:0   line 50, col 16 to line 50, col 26 of module C: 0
    2221:0   line 50, col 31 to line 50, col 41 of module C: 0
    2774:0 <Inv line 62, col 1 to line 62, col 3 of module C>
    2221:0   line 62, col 8 to line 68, col 26 of module C: 21
    2221:0   |line 62, col 11 to line 62, col 19 of module C: 21
    2221:0   |line 63, col 11 to line 63, col 19 of module C: 21
    2221:0   |line 64, col 11 to line 64, col 22 of module C: 21
    2221:0   ||line 60, col 17 to line 60, col 64 of module C: 21
    2221:0   |||line 60, col 42 to line 60, col 64 of module C: 5376
    2221:0   ||||line 60, col 55 to line 60, col 64 of module C: 21504
    2221:0   ||||line 60, col 51 to line 60, col 51 of module C: 5376
    2775:0   |||line 60, col 26 to line 60, col 38 of module C: 21:26880
    2221:0   ||||line 60, col 34 to line 60, col 37 of module C: 21
    2221:0   |line 65, col 23 to line 65, col 26 of module C: 21
    2221:0   |line 66, col 14 to line 68, col 26 of module C: 21
    2221:0   ||line 66, col 17 to line 66, col 27 of module C: 21
    2221:0   ||line 67, col 17 to line 67, col 40 of module C: 21
    2221:0   |||line 67, col 32 to line 67, col 40 of module C: 105
    2221:0   |||line 67, col 26 to line 67, col 29 of module C: 21
    2221:0   ||line 68, col 17 to line 68, col 26 of module C: 21
    2774:0 <Inv2 line 70, col 1 to line 70, col 4 of module C>
    2221:0   line 70, col 9 to line 76, col 27 of module C: 21
    2221:0   |line 70, col 12 to line 70, col 20 of module C: 21
    2221:0   |line 71, col 12 to line 71, col 20 of module C: 21
    2221:0   |line 72, col 12 to line 72, col 23 of module C: 21
    2221:0   ||line 60, col 17 to line 60, col 64 of module C: 21
    2221:0   |||line 60, col 42 to line 60, col 64 of module C: 10752
    2221:0   ||||line 60, col 55 to line 60, col 64 of module C: 48384
    2221:0   ||||line 60, col 51 to line 60, col 51 of module C: 10752
    2775:0   |||line 60, col 26 to line 60, col 38 of module C: 21:59136
    2221:0   ||||line 60, col 34 to line 60, col 37 of module C: 21
    2221:0   |line 73, col 24 to line 73, col 27 of module C: 21
    2221:0   |line 74, col 15 to line 76, col 27 of module C: 21
    2221:0   ||line 74, col 15 to line 74, col 28 of module C: 21
    2221:0   ||line 75, col 17 to line 76, col 27 of module C: 21
    2221:0   |||line 75, col 32 to line 76, col 27 of module C: 105
    2221:0   |||line 75, col 26 to line 75, col 29 of module C: 21
    2778:0 <Constraint line 56, col 1 to line 56, col 10 of module C>: 252:253
    2221:0   line 56, col 15 to line 56, col 20 of module C: 253
    2202:0 End of statistics.
    2199:0 253 states generated, 20 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 17.
    2268:0 The average outdegree of the complete state graph is 1 (minimum is 0, the maximum 1 and the 95th percentile is 1).
---*)
