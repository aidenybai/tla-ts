(*---
description: -coverage charges the elements that IsFiniteSet, Cardinality and = draw from lazy sets.
ref: tlc2/value/impl/EnumerableValue.java#elements
outcome: success
config: |
  INIT Init
  NEXT Next
  CHECK_DEADLOCK FALSE
  INVARIANTS Filter Products Unions Sizes Powers
args:
  - -coverage
  - "9999"
---*)
---- MODULE finite_checks ----
EXTENDS Naturals, FiniteSets
VARIABLE x
Init == x = {}
Next == \E e \in 1..3 \ x : x' = x \cup {e}
Filter == IsFiniteSet({e \in x : e > 1})
Products == IsFiniteSet(x \X [x -> BOOLEAN]) /\ IsFiniteSet([a : x, b : SUBSET x])
Unions == IsFiniteSet(UNION {{e, 0} : e \in x}) /\ IsFiniteSet({e \in x : e > 1} \cup (x \X x))
Powers == SUBSET {e \in x : e > 1} = SUBSET (x \ {1})
Sizes == Cardinality(SUBSET x) = 2 ^ Cardinality(x) /\ Cardinality(x \X x) = Cardinality(x) * Cardinality(x)
====

(*--- recorded
all:
  exit: 0
  transcript: |-
    2190:0 Finished computing initial states: 1 distinct state generated at <date>.
    2193:0 Model checking completed. No error has been found.
      Estimates of the probability that TLC did not check all reachable states
      because two distinct states had the same fingerprint:
      calculated (optimistic):  val = 2.2E-18
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <x line 16, col 10 to line 16, col 10 of module finite_checks>: 7
    2773:0 <Init line 17, col 1 to line 17, col 4 of module finite_checks>: 1:1
    2221:0   line 17, col 9 to line 17, col 14 of module finite_checks: 1
    2775:0   |line 17, col 13 to line 17, col 14 of module finite_checks: 1:4
    2772:0 <Next line 18, col 1 to line 18, col 4 of module finite_checks>: 7:12
    2221:0   line 18, col 29 to line 18, col 43 of module finite_checks: 12
    2221:0   |line 18, col 34 to line 18, col 43 of module finite_checks: 12
    2221:0   ||line 18, col 34 to line 18, col 34 of module finite_checks: 12
    2775:0   ||line 18, col 41 to line 18, col 43 of module finite_checks: 12:42
    2221:0   |||line 18, col 42 to line 18, col 42 of module finite_checks: 12
    2221:0   line 18, col 18 to line 18, col 25 of module finite_checks: 8
    2774:0 <Filter line 19, col 1 to line 19, col 6 of module finite_checks>
    2221:0   line 19, col 11 to line 19, col 40 of module finite_checks: 8
    2221:0   |line 19, col 23 to line 19, col 39 of module finite_checks: 8
    2221:0   ||line 19, col 34 to line 19, col 38 of module finite_checks: 12
    2221:0   ||line 19, col 30 to line 19, col 30 of module finite_checks: 8
    2774:0 <Products line 20, col 1 to line 20, col 8 of module finite_checks>
    2221:0   line 20, col 13 to line 20, col 82 of module finite_checks: 8
    2774:0 <Unions line 21, col 1 to line 21, col 6 of module finite_checks>
    2221:0   line 21, col 11 to line 21, col 95 of module finite_checks: 8
    2221:0   |line 21, col 11 to line 21, col 47 of module finite_checks: 8
    2221:0   ||line 21, col 23 to line 21, col 46 of module finite_checks: 8
    2221:0   |||line 21, col 29 to line 21, col 46 of module finite_checks: 8
    2221:0   ||||line 21, col 30 to line 21, col 35 of module finite_checks: 12
    2221:0   ||||line 21, col 45 to line 21, col 45 of module finite_checks: 8
    2221:0   |line 21, col 52 to line 21, col 95 of module finite_checks: 8
    2221:0   ||line 21, col 64 to line 21, col 94 of module finite_checks: 8
    2221:0   |||line 21, col 64 to line 21, col 80 of module finite_checks: 8
    2221:0   ||||line 21, col 75 to line 21, col 79 of module finite_checks: 12
    2221:0   ||||line 21, col 71 to line 21, col 71 of module finite_checks: 8
    2221:0   |||line 21, col 88 to line 21, col 93 of module finite_checks: 8
    2774:0 <Sizes line 23, col 1 to line 23, col 5 of module finite_checks>
    2221:0   line 23, col 10 to line 23, col 108 of module finite_checks: 8
    2774:0 <Powers line 22, col 1 to line 22, col 6 of module finite_checks>
    2221:0   line 22, col 11 to line 22, col 53 of module finite_checks: 8
    2221:0   |line 22, col 11 to line 22, col 34 of module finite_checks: 8
    2221:0   ||line 22, col 18 to line 22, col 34 of module finite_checks: 8
    2221:0   |||line 22, col 29 to line 22, col 33 of module finite_checks: 12
    2221:0   |||line 22, col 25 to line 22, col 25 of module finite_checks: 8
    2221:0   |line 22, col 38 to line 22, col 53 of module finite_checks: 8
    2202:0 End of statistics.
    2199:0 13 states generated, 8 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 4.
    2268:0 The average outdegree of the complete state graph is 1 (minimum is 0, the maximum 3 and the 95th percentile is 3).
---*)
