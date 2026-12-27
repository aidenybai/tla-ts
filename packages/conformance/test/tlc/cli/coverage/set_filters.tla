(*---
description: -coverage charges a set filter for the elements that it draws from each kind of set and for the ones it keeps.
ref: tlc2/value/impl/SetPredValue.java#elements
outcome: success
config: |
  INIT Init
  NEXT Next
  CHECK_DEADLOCK FALSE
  INVARIANTS Product Stored Powers Unions Joined Nested Functions Records Factors Bounds Parts Removed
args:
  - -coverage
  - "9999"
---*)
---- MODULE set_filters ----
EXTENDS Naturals, FiniteSets
VARIABLES x, pairs
Pairs == x \X {1, 2}
Init == x = {} /\ pairs = {}
Next == \E e \in (1..3) \ x : x' = x \cup {e} /\ pairs' = x' \X x'
Small(set) == {e \in set : TRUE}
Product == Cardinality({p \in Pairs : p[1] = p[2]}) <= 2
Stored == {p \in pairs : p[1] < p[2]} \subseteq pairs
Powers == {s \in SUBSET x : Cardinality(s) = 1} = {{e} : e \in x}
Unions == {e \in UNION {{d, d + 1} : d \in x} : e > 1} \subseteq 2..4
Joined == {p \in Pairs \cup (x \X {3}) : p[2] = 3} = x \X {3}
Nested == {e \in {d \in x : d > 1} : e < 3} \subseteq {2}
Functions == \A f \in {g \in [x -> {0, 1}] : \E e \in x : g[e] = 1} : \E e \in x : f[e] # 0
Records == {r \in [low : x, high : {e \in x : e > 1}] : r.low < r.high} = {} \/ Cardinality(x) > 0
Factors == \A p \in {e \in x : e > 1} \X {e \in x : e < 3} : p[1] + p[2] < 6
Bounds == x = {} \/ \E f \in [{1, 2} -> {e \in x : e < 4}] : f[1] = f[2]
Parts == UNION {{e \in x : e > d} : d \in x} \subseteq x
Removed == {e \in (1..4) \ x : e > 3} = {4}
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
    2779:0 <x line 16, col 11 to line 16, col 11 of module set_filters>: 7
    2779:0 <pairs line 16, col 14 to line 16, col 18 of module set_filters>: 7
    2773:0 <Init line 18, col 1 to line 18, col 4 of module set_filters>: 1:1
    2775:0   line 18, col 9 to line 18, col 14 of module set_filters: 1:8
    2221:0   line 18, col 19 to line 18, col 28 of module set_filters: 1
    2775:0   |line 18, col 27 to line 18, col 28 of module set_filters: 1:1
    2772:0 <Next line 19, col 1 to line 19, col 4 of module set_filters>: 7:12
    2221:0   line 19, col 31 to line 19, col 45 of module set_filters: 12
    2221:0   |line 19, col 36 to line 19, col 45 of module set_filters: 12
    2221:0   ||line 19, col 36 to line 19, col 36 of module set_filters: 12
    2775:0   ||line 19, col 43 to line 19, col 45 of module set_filters: 12:133
    2221:0   |||line 19, col 44 to line 19, col 44 of module set_filters: 12
    2221:0   line 19, col 50 to line 19, col 66 of module set_filters: 12
    2775:0   |line 19, col 59 to line 19, col 66 of module set_filters: 12:193
    2221:0   ||line 19, col 59 to line 19, col 60 of module set_filters: 12
    2221:0   ||line 19, col 65 to line 19, col 66 of module set_filters: 12
    2221:0   line 19, col 18 to line 19, col 27 of module set_filters: 8
    2774:0 <Product line 21, col 1 to line 21, col 7 of module set_filters>
    2221:0   line 21, col 12 to line 21, col 56 of module set_filters: 8
    2221:0   |line 21, col 12 to line 21, col 51 of module set_filters: 8
    2775:0   ||line 21, col 24 to line 21, col 50 of module set_filters: 8:32
    2221:0   |||line 21, col 39 to line 21, col 49 of module set_filters: 24
    2221:0   |||line 21, col 31 to line 21, col 35 of module set_filters: 8
    2775:0   ||||line 17, col 10 to line 17, col 20 of module set_filters: 8:48
    2221:0   |||||line 17, col 10 to line 17, col 10 of module set_filters: 8
    2775:0   |||||line 17, col 15 to line 17, col 20 of module set_filters: 8:43
    2774:0 <Stored line 22, col 1 to line 22, col 6 of module set_filters>
    2221:0   line 22, col 11 to line 22, col 53 of module set_filters: 8
    2775:0   |line 22, col 11 to line 22, col 37 of module set_filters: 8:25
    2221:0   ||line 22, col 26 to line 22, col 36 of module set_filters: 24
    2221:0   ||line 22, col 18 to line 22, col 22 of module set_filters: 8
    2221:0   |line 22, col 49 to line 22, col 53 of module set_filters: 8
    2774:0 <Powers line 23, col 1 to line 23, col 6 of module set_filters>
    2221:0   line 23, col 11 to line 23, col 65 of module set_filters: 8
    2775:0   |line 23, col 11 to line 23, col 47 of module set_filters: 8:39
    2221:0   ||line 23, col 29 to line 23, col 46 of module set_filters: 27
    2221:0   ||line 23, col 18 to line 23, col 25 of module set_filters: 8
    2221:0   |line 23, col 51 to line 23, col 65 of module set_filters: 8
    2221:0   ||line 23, col 52 to line 23, col 54 of module set_filters: 12
    2221:0   ||line 23, col 64 to line 23, col 64 of module set_filters: 8
    2774:0 <Unions line 24, col 1 to line 24, col 6 of module set_filters>
    2221:0   line 24, col 11 to line 24, col 69 of module set_filters: 8
    2775:0   |line 24, col 11 to line 24, col 54 of module set_filters: 8:24
    2221:0   ||line 24, col 49 to line 24, col 53 of module set_filters: 20
    2221:0   ||line 24, col 18 to line 24, col 45 of module set_filters: 8
    2775:0   |||line 24, col 24 to line 24, col 45 of module set_filters: 8:28
    2221:0   ||||line 24, col 25 to line 24, col 34 of module set_filters: 12
    2221:0   ||||line 24, col 44 to line 24, col 44 of module set_filters: 8
    2221:0   |line 24, col 66 to line 24, col 69 of module set_filters: 8
    2774:0 <Joined line 25, col 1 to line 25, col 6 of module set_filters>
    2221:0   line 25, col 11 to line 25, col 61 of module set_filters: 8
    2775:0   |line 25, col 11 to line 25, col 50 of module set_filters: 8:48
    2221:0   ||line 25, col 42 to line 25, col 49 of module set_filters: 36
    2775:0   ||line 25, col 18 to line 25, col 38 of module set_filters: 8:44
    2221:0   |||line 25, col 18 to line 25, col 22 of module set_filters: 8
    2775:0   ||||line 17, col 10 to line 17, col 20 of module set_filters: 8:48
    2221:0   |||||line 17, col 10 to line 17, col 10 of module set_filters: 8
    2775:0   |||||line 17, col 15 to line 17, col 20 of module set_filters: 8:43
    2775:0   |||line 25, col 30 to line 25, col 37 of module set_filters: 8:24
    2221:0   ||||line 25, col 30 to line 25, col 30 of module set_filters: 8
    2775:0   ||||line 25, col 35 to line 25, col 37 of module set_filters: 8:31
    2775:0   |line 25, col 54 to line 25, col 61 of module set_filters: 8:36
    2221:0   ||line 25, col 54 to line 25, col 54 of module set_filters: 8
    2775:0   ||line 25, col 59 to line 25, col 61 of module set_filters: 8:31
    2774:0 <Nested line 26, col 1 to line 26, col 6 of module set_filters>
    2221:0   line 26, col 11 to line 26, col 57 of module set_filters: 8
    2775:0   |line 26, col 11 to line 26, col 43 of module set_filters: 8:12
    2221:0   ||line 26, col 38 to line 26, col 42 of module set_filters: 8
    2775:0   ||line 26, col 18 to line 26, col 34 of module set_filters: 8:16
    2221:0   |||line 26, col 29 to line 26, col 33 of module set_filters: 12
    2221:0   |||line 26, col 25 to line 26, col 25 of module set_filters: 8
    2221:0   |line 26, col 55 to line 26, col 57 of module set_filters: 8
    2774:0 <Functions line 27, col 1 to line 27, col 9 of module set_filters>
    2221:0   line 27, col 14 to line 27, col 91 of module set_filters: 8
    2221:0   |line 27, col 71 to line 27, col 91 of module set_filters: 19
    2221:0   ||line 27, col 84 to line 27, col 91 of module set_filters: 26
    2221:0   ||line 27, col 80 to line 27, col 80 of module set_filters: 19
    2775:0   |line 27, col 23 to line 27, col 67 of module set_filters: 8:73
    2221:0   ||line 27, col 46 to line 27, col 66 of module set_filters: 27
    2221:0   |||line 27, col 59 to line 27, col 66 of module set_filters: 38
    2221:0   |||line 27, col 55 to line 27, col 55 of module set_filters: 27
    2775:0   ||line 27, col 30 to line 27, col 42 of module set_filters: 8:55
    2221:0   |||line 27, col 31 to line 27, col 31 of module set_filters: 8
    2775:0   |||line 27, col 36 to line 27, col 41 of module set_filters: 8:62
    2774:0 <Records line 28, col 1 to line 28, col 7 of module set_filters>
    2221:0   line 28, col 12 to line 28, col 98 of module set_filters: 8
    2221:0   |line 28, col 12 to line 28, col 76 of module set_filters: 8
    2775:0   ||line 28, col 12 to line 28, col 71 of module set_filters: 8:22
    2221:0   |||line 28, col 57 to line 28, col 70 of module set_filters: 16
    2775:0   |||line 28, col 19 to line 28, col 53 of module set_filters: 8:32
    2221:0   ||||line 28, col 20 to line 28, col 26 of module set_filters: 8
    2775:0   ||||line 28, col 36 to line 28, col 52 of module set_filters: 8:33
    2221:0   |||||line 28, col 47 to line 28, col 51 of module set_filters: 12
    2221:0   |||||line 28, col 43 to line 28, col 43 of module set_filters: 8
    2221:0   ||line 28, col 75 to line 28, col 76 of module set_filters: 8
    2221:0   |line 28, col 81 to line 28, col 98 of module set_filters: 4
    2774:0 <Factors line 29, col 1 to line 29, col 7 of module set_filters>
    2221:0   line 29, col 12 to line 29, col 76 of module set_filters: 8
    2221:0   |line 29, col 62 to line 29, col 76 of module set_filters: 10
    2775:0   |line 29, col 21 to line 29, col 58 of module set_filters: 8:48
    2775:0   ||line 29, col 21 to line 29, col 37 of module set_filters: 8:12
    2221:0   |||line 29, col 32 to line 29, col 36 of module set_filters: 12
    2221:0   |||line 29, col 28 to line 29, col 28 of module set_filters: 8
    2775:0   ||line 29, col 42 to line 29, col 58 of module set_filters: 8:22
    2221:0   |||line 29, col 53 to line 29, col 57 of module set_filters: 12
    2221:0   |||line 29, col 49 to line 29, col 49 of module set_filters: 8
    2774:0 <Bounds line 30, col 1 to line 30, col 6 of module set_filters>
    2221:0   line 30, col 11 to line 30, col 72 of module set_filters: 8
    2221:0   |line 30, col 11 to line 30, col 16 of module set_filters: 8
    2221:0   |line 30, col 21 to line 30, col 72 of module set_filters: 7
    2221:0   ||line 30, col 62 to line 30, col 72 of module set_filters: 7
    2775:0   ||line 30, col 30 to line 30, col 58 of module set_filters: 7:86
    2221:0   |||line 30, col 31 to line 30, col 36 of module set_filters: 7
    2775:0   |||line 30, col 41 to line 30, col 57 of module set_filters: 7:62
    2221:0   ||||line 30, col 52 to line 30, col 56 of module set_filters: 12
    2221:0   ||||line 30, col 48 to line 30, col 48 of module set_filters: 7
    2774:0 <Parts line 31, col 1 to line 31, col 5 of module set_filters>
    2221:0   line 31, col 10 to line 31, col 56 of module set_filters: 8
    2221:0   |line 31, col 10 to line 31, col 44 of module set_filters: 8
    2775:0   ||line 31, col 16 to line 31, col 44 of module set_filters: 8:13
    2221:0   |||line 31, col 17 to line 31, col 33 of module set_filters: 12
    2221:0   ||||line 31, col 28 to line 31, col 32 of module set_filters: 24
    2221:0   ||||line 31, col 24 to line 31, col 24 of module set_filters: 12
    2221:0   |||line 31, col 43 to line 31, col 43 of module set_filters: 8
    2221:0   |line 31, col 56 to line 31, col 56 of module set_filters: 8
    2774:0 <Removed line 32, col 1 to line 32, col 7 of module set_filters>
    2221:0   line 32, col 12 to line 32, col 43 of module set_filters: 8
    2221:0   |line 32, col 12 to line 32, col 37 of module set_filters: 8
    2221:0   ||line 32, col 32 to line 32, col 36 of module set_filters: 20
    2221:0   ||line 32, col 19 to line 32, col 28 of module set_filters: 8
    2221:0   |line 32, col 41 to line 32, col 43 of module set_filters: 8
    2202:0 End of statistics.
    2199:0 13 states generated, 8 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 4.
    2268:0 The average outdegree of the complete state graph is 1 (minimum is 0, the maximum 3 and the 95th percentile is 3).
---*)
