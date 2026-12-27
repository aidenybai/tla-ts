(*---
description: "-coverage charges the elements that quantifiers, \\subseteq and = draw from lazy unions, differences, intersections, products, records and functions."
ref: tlc2/value/impl/EnumerableValue.java#elements
outcome: success
config: |
  INIT Init
  NEXT Next
  CHECK_DEADLOCK FALSE
  INVARIANTS Unions Difference Intersection Flattened Subsets Records Functions Equal
args:
  - -coverage
  - "9999"
---*)
---- MODULE lazy_sets ----
EXTENDS Naturals, FiniteSets
VARIABLE x
Pairs == {1, 2} \X {1, 2}
Init == x = {}
Next == \E e \in 1..3 \ x : x' = x \cup {e}
Unions == \E s \in (SUBSET x) \cup {{0}} : 0 \in s
Difference == \A p \in (x \X x) \ Pairs : p[1] = 3 \/ p[2] = 3
Intersection == \A p \in Pairs \cap (x \X x) : p[1] \in x
Flattened == \A e \in UNION {{d, d + 1} : d \in x} : e \in 1..4
Subsets == (SUBSET {e \in x : e < 3}) \subseteq SUBSET {1, 2}
Records == [a : x, b : {e \in x : e > 1}] \subseteq [a : 1..3, b : 1..3]
Functions == {f \in [x -> {0, 1}] : \A e \in x : f[e] = 0} # {}
Equal == (x \cup {1}) = ({1} \cup x) /\ UNION {x, {}} = x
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
    2779:0 <x line 16, col 10 to line 16, col 10 of module lazy_sets>: 7
    2773:0 <Init line 18, col 1 to line 18, col 4 of module lazy_sets>: 1:1
    2221:0   line 18, col 9 to line 18, col 14 of module lazy_sets: 1
    2775:0   |line 18, col 13 to line 18, col 14 of module lazy_sets: 1:5
    2772:0 <Next line 19, col 1 to line 19, col 4 of module lazy_sets>: 7:12
    2221:0   line 19, col 29 to line 19, col 43 of module lazy_sets: 12
    2221:0   |line 19, col 34 to line 19, col 43 of module lazy_sets: 12
    2221:0   ||line 19, col 34 to line 19, col 34 of module lazy_sets: 12
    2775:0   ||line 19, col 41 to line 19, col 43 of module lazy_sets: 12:73
    2221:0   |||line 19, col 42 to line 19, col 42 of module lazy_sets: 12
    2221:0   line 19, col 18 to line 19, col 25 of module lazy_sets: 8
    2774:0 <Unions line 20, col 1 to line 20, col 6 of module lazy_sets>
    2221:0   line 20, col 11 to line 20, col 50 of module lazy_sets: 8
    2221:0   |line 20, col 44 to line 20, col 50 of module lazy_sets: 16
    2221:0   |line 20, col 20 to line 20, col 40 of module lazy_sets: 8
    2221:0   ||line 20, col 21 to line 20, col 28 of module lazy_sets: 8
    2775:0   ||line 20, col 36 to line 20, col 40 of module lazy_sets: 8:145
    2221:0   |||line 20, col 37 to line 20, col 39 of module lazy_sets: 8
    2774:0 <Difference line 21, col 1 to line 21, col 10 of module lazy_sets>
    2221:0   line 21, col 15 to line 21, col 62 of module lazy_sets: 8
    2221:0   |line 21, col 43 to line 21, col 62 of module lazy_sets: 12
    2221:0   ||line 21, col 43 to line 21, col 50 of module lazy_sets: 12
    2221:0   ||line 21, col 55 to line 21, col 62 of module lazy_sets: 4
    2221:0   |line 21, col 24 to line 21, col 39 of module lazy_sets: 8
    2775:0   ||line 21, col 25 to line 21, col 30 of module lazy_sets: 8:48
    2221:0   |||line 21, col 25 to line 21, col 25 of module lazy_sets: 8
    2221:0   |||line 21, col 30 to line 21, col 30 of module lazy_sets: 8
    2221:0   ||line 21, col 35 to line 21, col 39 of module lazy_sets: 8
    2774:0 <Intersection line 22, col 1 to line 22, col 12 of module lazy_sets>
    2221:0   line 22, col 17 to line 22, col 57 of module lazy_sets: 8
    2221:0   |line 22, col 48 to line 22, col 57 of module lazy_sets: 12
    2221:0   |line 22, col 26 to line 22, col 44 of module lazy_sets: 8
    2774:0 <Flattened line 23, col 1 to line 23, col 9 of module lazy_sets>
    2221:0   line 23, col 14 to line 23, col 63 of module lazy_sets: 8
    2221:0   |line 23, col 54 to line 23, col 63 of module lazy_sets: 20
    2221:0   |line 23, col 23 to line 23, col 50 of module lazy_sets: 8
    2775:0   ||line 23, col 29 to line 23, col 50 of module lazy_sets: 8:28
    2221:0   |||line 23, col 30 to line 23, col 39 of module lazy_sets: 12
    2221:0   |||line 23, col 49 to line 23, col 49 of module lazy_sets: 8
    2774:0 <Subsets line 24, col 1 to line 24, col 7 of module lazy_sets>
    2221:0   line 24, col 12 to line 24, col 61 of module lazy_sets: 8
    2221:0   |line 24, col 13 to line 24, col 36 of module lazy_sets: 8
    2775:0   ||line 24, col 20 to line 24, col 36 of module lazy_sets: 8:16
    2221:0   |||line 24, col 31 to line 24, col 35 of module lazy_sets: 12
    2221:0   |||line 24, col 27 to line 24, col 27 of module lazy_sets: 8
    2221:0   |line 24, col 49 to line 24, col 61 of module lazy_sets: 8
    2774:0 <Records line 25, col 1 to line 25, col 7 of module lazy_sets>
    2221:0   line 25, col 12 to line 25, col 72 of module lazy_sets: 8
    2775:0   |line 25, col 12 to line 25, col 41 of module lazy_sets: 8:32
    2221:0   ||line 25, col 13 to line 25, col 17 of module lazy_sets: 8
    2775:0   ||line 25, col 24 to line 25, col 40 of module lazy_sets: 8:33
    2221:0   |||line 25, col 35 to line 25, col 39 of module lazy_sets: 12
    2221:0   |||line 25, col 31 to line 25, col 31 of module lazy_sets: 8
    2221:0   |line 25, col 53 to line 25, col 72 of module lazy_sets: 8
    2774:0 <Functions line 26, col 1 to line 26, col 9 of module lazy_sets>
    2221:0   line 26, col 14 to line 26, col 63 of module lazy_sets: 8
    2775:0   |line 26, col 14 to line 26, col 58 of module lazy_sets: 8:35
    2221:0   ||line 26, col 37 to line 26, col 57 of module lazy_sets: 27
    2221:0   |||line 26, col 50 to line 26, col 57 of module lazy_sets: 38
    2221:0   |||line 26, col 46 to line 26, col 46 of module lazy_sets: 27
    2775:0   ||line 26, col 21 to line 26, col 33 of module lazy_sets: 8:55
    2221:0   |||line 26, col 22 to line 26, col 22 of module lazy_sets: 8
    2775:0   |||line 26, col 27 to line 26, col 32 of module lazy_sets: 8:62
    2221:0   |line 26, col 62 to line 26, col 63 of module lazy_sets: 8
    2774:0 <Equal line 27, col 1 to line 27, col 5 of module lazy_sets>
    2221:0   line 27, col 10 to line 27, col 57 of module lazy_sets: 8
    2221:0   |line 27, col 10 to line 27, col 36 of module lazy_sets: 8
    2221:0   ||line 27, col 11 to line 27, col 20 of module lazy_sets: 8
    2221:0   |||line 27, col 11 to line 27, col 11 of module lazy_sets: 8
    2775:0   |||line 27, col 18 to line 27, col 20 of module lazy_sets: 8:14
    2221:0   ||line 27, col 26 to line 27, col 35 of module lazy_sets: 8
    2221:0   |line 27, col 41 to line 27, col 57 of module lazy_sets: 8
    2202:0 End of statistics.
    2199:0 13 states generated, 8 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 4.
    2268:0 The average outdegree of the complete state graph is 1 (minimum is 0, the maximum 3 and the 95th percentile is 3).
---*)
