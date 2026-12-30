(*---
description: -coverage charges a state for the elements of a SUBSET, a product, a set of functions, a UNION or a set filter that it stores.
ref: tlc2/value/impl/EnumerableValue.java#toSetEnum
outcome: success
config: |
  INIT Init
  NEXT Next
  CHECK_DEADLOCK FALSE
  INVARIANTS Read Sub
args:
  - -coverage
  - "9999"
---*)
---- MODULE stored_sets ----
EXTENDS Naturals, FiniteSets
VARIABLES x, size
Init == size = 1 /\ x = SUBSET {1}
Next ==
  \/ size < 3 /\ size' = size + 1 /\ x' = SUBSET (1..size')
  \/ size = 3 /\ size' = 4 /\ x' = {1, 2} \X {1, 2}
  \/ size = 4 /\ size' = 5 /\ x' = [{1, 2} -> SUBSET {1}]
  \/ size = 5 /\ size' = 6 /\ x' = UNION {{{1}}, {{2}, {1, 2}}}
  \/ size = 6 /\ size' = 7 /\ x' = {e \in SUBSET {1, 2} : Cardinality(e) = 1}
Read == \E e \in x : e = e
Sub == x \subseteq x /\ x = {e \in x : TRUE}
====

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
    2779:0 <size line 16, col 14 to line 16, col 17 of module stored_sets>: 6
    2779:0 <x line 16, col 11 to line 16, col 11 of module stored_sets>: 6
    2773:0 <Init line 17, col 1 to line 17, col 4 of module stored_sets>: 1:1
    2221:0   line 17, col 21 to line 17, col 34 of module stored_sets: 1
    2775:0   |line 17, col 25 to line 17, col 34 of module stored_sets: 1:7
    2775:0   ||line 17, col 32 to line 17, col 34 of module stored_sets: 1:2
    2772:0 <Next line 18, col 1 to line 18, col 4 of module stored_sets (19 6 19 59)>: 2:2
    2221:0   line 19, col 6 to line 19, col 13 of module stored_sets: 2
    2221:0   |line 19, col 6 to line 19, col 9 of module stored_sets: 7
    2221:0   line 19, col 18 to line 19, col 33 of module stored_sets: 2
    2221:0   line 19, col 38 to line 19, col 59 of module stored_sets: 2
    2775:0   |line 19, col 43 to line 19, col 59 of module stored_sets: 2:30
    2221:0   ||line 19, col 51 to line 19, col 58 of module stored_sets: 2
    2772:0 <Next line 18, col 1 to line 18, col 4 of module stored_sets (20 6 20 51)>: 1:1
    2221:0   line 20, col 6 to line 20, col 13 of module stored_sets: 8
    2221:0   |line 20, col 6 to line 20, col 9 of module stored_sets: 7
    2221:0   line 20, col 18 to line 20, col 26 of module stored_sets: 1
    2221:0   line 20, col 31 to line 20, col 51 of module stored_sets: 1
    2775:0   |line 20, col 36 to line 20, col 51 of module stored_sets: 1:24
    2775:0   ||line 20, col 36 to line 20, col 41 of module stored_sets: 1:3
    2775:0   ||line 20, col 46 to line 20, col 51 of module stored_sets: 1:7
    2772:0 <Next line 18, col 1 to line 18, col 4 of module stored_sets (21 6 21 57)>: 1:1
    2221:0   line 21, col 6 to line 21, col 13 of module stored_sets: 8
    2221:0   |line 21, col 6 to line 21, col 9 of module stored_sets: 7
    2221:0   line 21, col 18 to line 21, col 26 of module stored_sets: 1
    2221:0   line 21, col 31 to line 21, col 57 of module stored_sets: 1
    2775:0   |line 21, col 36 to line 21, col 57 of module stored_sets: 1:24
    2221:0   ||line 21, col 37 to line 21, col 42 of module stored_sets: 1
    2775:0   ||line 21, col 47 to line 21, col 56 of module stored_sets: 1:12
    2221:0   |||line 21, col 54 to line 21, col 56 of module stored_sets: 1
    2772:0 <Next line 18, col 1 to line 18, col 4 of module stored_sets (22 6 22 63)>: 1:1
    2221:0   line 22, col 6 to line 22, col 13 of module stored_sets: 8
    2221:0   |line 22, col 6 to line 22, col 9 of module stored_sets: 7
    2221:0   line 22, col 18 to line 22, col 26 of module stored_sets: 1
    2221:0   line 22, col 31 to line 22, col 63 of module stored_sets: 1
    2221:0   |line 22, col 36 to line 22, col 63 of module stored_sets: 1
    2775:0   ||line 22, col 42 to line 22, col 63 of module stored_sets: 1:10
    2221:0   |||line 22, col 43 to line 22, col 47 of module stored_sets: 1
    2221:0   |||line 22, col 50 to line 22, col 62 of module stored_sets: 1
    2772:0 <Next line 18, col 1 to line 18, col 4 of module stored_sets (23 6 23 77)>: 1:1
    2221:0   line 23, col 6 to line 23, col 13 of module stored_sets: 8
    2221:0   |line 23, col 6 to line 23, col 9 of module stored_sets: 7
    2221:0   line 23, col 18 to line 23, col 26 of module stored_sets: 1
    2221:0   line 23, col 31 to line 23, col 77 of module stored_sets: 1
    2775:0   |line 23, col 36 to line 23, col 77 of module stored_sets: 1:14
    2221:0   ||line 23, col 59 to line 23, col 76 of module stored_sets: 4
    2221:0   ||line 23, col 43 to line 23, col 55 of module stored_sets: 1
    2774:0 <Read line 24, col 1 to line 24, col 4 of module stored_sets>
    2221:0   line 24, col 9 to line 24, col 26 of module stored_sets: 7
    2774:0 <Sub line 25, col 1 to line 25, col 3 of module stored_sets>
    2221:0   line 25, col 8 to line 25, col 44 of module stored_sets: 7
    2221:0   |line 25, col 8 to line 25, col 20 of module stored_sets: 7
    2221:0   |line 25, col 25 to line 25, col 44 of module stored_sets: 7
    2221:0   ||line 25, col 25 to line 25, col 25 of module stored_sets: 7
    2775:0   ||line 25, col 29 to line 25, col 44 of module stored_sets: 7:48
    2221:0   |||line 25, col 40 to line 25, col 43 of module stored_sets: 27
    2221:0   |||line 25, col 36 to line 25, col 36 of module stored_sets: 7
    2202:0 End of statistics.
    2199:0 7 states generated, 7 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 7.
    2268:0 The average outdegree of the complete state graph is 1 (minimum is 0, the maximum 1 and the 95th percentile is 1).
---*)
