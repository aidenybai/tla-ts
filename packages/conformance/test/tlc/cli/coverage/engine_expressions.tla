(*---
description: -coverage counts the operands, arguments, LET values, quantifiers, sets and functions of an invariant in a search that the typed tier finishes.
ref: tlc2/tool/impl/Tool.java#eval
outcome: success
config: |
  INIT Init
  NEXT Next
  INVARIANT Arguments
  INVARIANT Applied
  INVARIANT Lets
  INVARIANT Branches
  INVARIANT Chains
  INVARIANT Quantified
  INVARIANT Chosen
  INVARIANT Filtered
  INVARIANT Mapped
  INVARIANT Subtracted
  INVARIANT Intersected
  INVARIANT United
  INVARIANT Built
args:
  - -coverage
  - "9999"
---*)
---- MODULE engine_expressions ----
EXTENDS Naturals, FiniteSets
VARIABLES x, y, z

Init == x \in 0..40 /\ y \in 0..40 /\ z = 0
Next ==
  \/ x' = (x + 1) % 41 /\ UNCHANGED <<y, z>>
  \/ x > y /\ z' = (z + 1) % 5 /\ UNCHANGED <<x, y>>

Twice(value) == value + value
First(value, other) == value
Grid == [row \in 0..1, column \in 0..1 |-> row + column]

Arguments == Twice(x + 1) + First(y, x * z) > x
Applied == Grid[x % 2, y % 2] < 3
Lets == LET sum == LET twice == x + x IN twice + y
            unused == x * z
        IN x > 3 => sum + sum >= x
Branches ==
  CASE x < 5 -> y + 0 >= 0
    [] x < 10 /\ y < 5 -> z + 0 >= 0
    [] OTHER -> IF y > z THEN x + 1 > 5 ELSE z + 1 > 0
Chains ==
  /\ x < 5 /\ y < 5 /\ z < 5 => x + y + z < 13
  /\ x > 5 \/ y > 5 \/ z + 1 > 0 \/ x + 2 > 0
  /\ (x > 5 <=> y > 5) \/ x # y
Quantified ==
  /\ \A i \in {x, y} : i + 1 > 0
  /\ \E i \in {x, y, z} : i >= y
  /\ \A i, j \in 0..1 : i + j < 3
Chosen == (CHOOSE i \in {x, y} : i >= y) >= y
Filtered == \A i \in {j \in {x, y} : j > z} : i > z
Mapped == \A i \in {j + z : j \in {x, y}} : i >= z
Subtracted == \A i \in {x, y} \ {z, 3} : i # z
Intersected == \A i \in {x, y} \cap {y, z} : i + 1 > 0
United ==
  /\ Cardinality({x, y} \cup {z}) < 4
  /\ Cardinality({j \in {x} : j > 5} \cup {y, z + 1}) < 4
Built == [i \in 0..1 |-> x + i] # [i \in 0..1 |-> y + z + 20]
====

(*--- recorded
all:
  exit: 0
  transcript: |-
    2269:0 Computed 2 initial states...
    2269:0 Computed 4 initial states...
    2269:0 Computed 8 initial states...
    2269:0 Computed 16 initial states...
    2269:0 Computed 32 initial states...
    2269:0 Computed 64 initial states...
    2269:0 Computed 128 initial states...
    2269:0 Computed 256 initial states...
    2269:0 Computed 512 initial states...
    2269:0 Computed 1024 initial states...
    2190:0 Finished computing initial states: 1681 distinct states generated at <date>.
    2193:0 Model checking completed. No error has been found.
      Estimates of the probability that TLC did not check all reachable states
      because two distinct states had the same fingerprint:
      calculated (optimistic):  val = 2.6E-12
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <x line 27, col 11 to line 27, col 11 of module engine_expressions>: 41
    2779:0 <y line 27, col 14 to line 27, col 14 of module engine_expressions>: 40
    2779:0 <z line 27, col 17 to line 27, col 17 of module engine_expressions>: 4
    2773:0 <Init line 29, col 1 to line 29, col 4 of module engine_expressions>: 1681:1681
    2221:0   line 29, col 9 to line 29, col 19 of module engine_expressions: 1
    2221:0   line 29, col 24 to line 29, col 34 of module engine_expressions: 41
    2221:0   line 29, col 39 to line 29, col 43 of module engine_expressions: 1681
    2772:0 <Next line 30, col 1 to line 30, col 4 of module engine_expressions (31 6 31 44)>: 3280:8241
    2221:0   line 31, col 6 to line 31, col 22 of module engine_expressions: 8241
    2221:0   line 31, col 27 to line 31, col 44 of module engine_expressions: 8241
    2772:0 <Next line 30, col 1 to line 30, col 4 of module engine_expressions (32 6 32 52)>: 3280:4100
    2221:0   line 32, col 6 to line 32, col 10 of module engine_expressions: 4100
    2221:0   |line 32, col 6 to line 32, col 6 of module engine_expressions: 8241
    2221:0   |line 32, col 10 to line 32, col 10 of module engine_expressions: 8241
    2221:0   line 32, col 15 to line 32, col 30 of module engine_expressions: 4100
    2221:0   line 32, col 35 to line 32, col 52 of module engine_expressions: 4100
    2774:0 <Arguments line 38, col 1 to line 38, col 9 of module engine_expressions>
    2221:0   line 38, col 14 to line 38, col 47 of module engine_expressions: 8241
    2774:0 <Applied line 39, col 1 to line 39, col 7 of module engine_expressions>
    2221:0   line 39, col 12 to line 39, col 33 of module engine_expressions: 8241
    2774:0 <Lets line 40, col 1 to line 40, col 4 of module engine_expressions>
    2221:0   line 40, col 42 to line 40, col 50 of module engine_expressions: 7437
    2221:0   line 42, col 12 to line 42, col 34 of module engine_expressions: 8241
    2221:0   |line 42, col 12 to line 42, col 16 of module engine_expressions: 8241
    2221:0   |line 42, col 21 to line 42, col 34 of module engine_expressions: 7437
    2774:0 <Branches line 43, col 1 to line 43, col 8 of module engine_expressions>
    2221:0   line 44, col 3 to line 46, col 54 of module engine_expressions: 8241
    2221:0   |line 44, col 8 to line 44, col 12 of module engine_expressions: 8241
    2221:0   |line 44, col 17 to line 44, col 26 of module engine_expressions: 1005
    2221:0   |line 45, col 8 to line 45, col 22 of module engine_expressions: 7236
    2221:0   ||line 45, col 8 to line 45, col 13 of module engine_expressions: 7236
    2221:0   ||line 45, col 18 to line 45, col 22 of module engine_expressions: 1005
    2221:0   |line 45, col 27 to line 45, col 36 of module engine_expressions: 125
    2221:0   |line 46, col 17 to line 46, col 54 of module engine_expressions: 7111
    2221:0   ||line 46, col 20 to line 46, col 24 of module engine_expressions: 7111
    2221:0   ||line 46, col 31 to line 46, col 39 of module engine_expressions: 6646
    2221:0   ||line 46, col 46 to line 46, col 54 of module engine_expressions: 465
    2774:0 <Chains line 47, col 1 to line 47, col 6 of module engine_expressions>
    2221:0   line 48, col 3 to line 50, col 31 of module engine_expressions: 8241
    2221:0   |line 48, col 6 to line 48, col 46 of module engine_expressions: 8241
    2221:0   ||line 48, col 6 to line 48, col 28 of module engine_expressions: 8241
    2221:0   |||line 48, col 6 to line 48, col 19 of module engine_expressions: 8241
    2221:0   ||||line 48, col 6 to line 48, col 10 of module engine_expressions: 8241
    2221:0   ||||line 48, col 15 to line 48, col 19 of module engine_expressions: 1005
    2221:0   |||line 48, col 24 to line 48, col 28 of module engine_expressions: 125
    2221:0   ||line 48, col 33 to line 48, col 46 of module engine_expressions: 125
    2221:0   |line 49, col 6 to line 49, col 45 of module engine_expressions: 8241
    2221:0   ||line 49, col 6 to line 49, col 32 of module engine_expressions: 8241
    2221:0   |||line 49, col 6 to line 49, col 19 of module engine_expressions: 8241
    2221:0   ||||line 49, col 6 to line 49, col 10 of module engine_expressions: 8241
    2221:0   ||||line 49, col 15 to line 49, col 19 of module engine_expressions: 1206
    2221:0   |||line 49, col 24 to line 49, col 32 of module engine_expressions: 180
    2221:0   |line 50, col 6 to line 50, col 31 of module engine_expressions: 8241
    2221:0   ||line 50, col 7 to line 50, col 21 of module engine_expressions: 8241
    2221:0   ||line 50, col 27 to line 50, col 31 of module engine_expressions: 2076
    2774:0 <Quantified line 51, col 1 to line 51, col 10 of module engine_expressions>
    2221:0   line 52, col 3 to line 54, col 33 of module engine_expressions: 8241
    2221:0   |line 52, col 6 to line 52, col 32 of module engine_expressions: 8241
    2221:0   ||line 52, col 24 to line 52, col 32 of module engine_expressions: 16281
    2775:0   ||line 52, col 15 to line 52, col 20 of module engine_expressions: 8241:24522
    2221:0   |||line 52, col 16 to line 52, col 16 of module engine_expressions: 8241
    2221:0   |||line 52, col 19 to line 52, col 19 of module engine_expressions: 8241
    2221:0   |line 53, col 6 to line 53, col 32 of module engine_expressions: 8241
    2221:0   ||line 53, col 27 to line 53, col 32 of module engine_expressions: 19621
    2775:0   ||line 53, col 15 to line 53, col 23 of module engine_expressions: 8241:27862
    2221:0   |||line 53, col 16 to line 53, col 16 of module engine_expressions: 8241
    2221:0   |||line 53, col 19 to line 53, col 19 of module engine_expressions: 8241
    2221:0   |||line 53, col 22 to line 53, col 22 of module engine_expressions: 8241
    2221:0   |line 54, col 6 to line 54, col 33 of module engine_expressions: 8241
    2221:0   ||line 54, col 25 to line 54, col 33 of module engine_expressions: 32964
    2221:0   ||line 54, col 18 to line 54, col 21 of module engine_expressions: 8241
    2774:0 <Chosen line 55, col 1 to line 55, col 6 of module engine_expressions>
    2221:0   line 55, col 11 to line 55, col 45 of module engine_expressions: 8241
    2221:0   |line 55, col 12 to line 55, col 39 of module engine_expressions: 8241
    2221:0   ||line 55, col 34 to line 55, col 39 of module engine_expressions: 12181
    2775:0   ||line 55, col 25 to line 55, col 30 of module engine_expressions: 8241:12181
    2221:0   |||line 55, col 26 to line 55, col 26 of module engine_expressions: 8241
    2221:0   |||line 55, col 29 to line 55, col 29 of module engine_expressions: 8241
    2221:0   |line 55, col 45 to line 55, col 45 of module engine_expressions: 8241
    2774:0 <Filtered line 56, col 1 to line 56, col 8 of module engine_expressions>
    2221:0   line 56, col 13 to line 56, col 51 of module engine_expressions: 8241
    2221:0   |line 56, col 47 to line 56, col 51 of module engine_expressions: 15080
    2775:0   |line 56, col 22 to line 56, col 43 of module engine_expressions: 8241:23321
    2221:0   ||line 56, col 38 to line 56, col 42 of module engine_expressions: 16281
    2775:0   ||line 56, col 29 to line 56, col 34 of module engine_expressions: 8241:24522
    2221:0   |||line 56, col 30 to line 56, col 30 of module engine_expressions: 8241
    2221:0   |||line 56, col 33 to line 56, col 33 of module engine_expressions: 8241
    2774:0 <Mapped line 57, col 1 to line 57, col 6 of module engine_expressions>
    2221:0   line 57, col 11 to line 57, col 50 of module engine_expressions: 8241
    2221:0   |line 57, col 45 to line 57, col 50 of module engine_expressions: 16281
    2775:0   |line 57, col 20 to line 57, col 41 of module engine_expressions: 8241:24522
    2221:0   ||line 57, col 21 to line 57, col 25 of module engine_expressions: 16281
    2775:0   ||line 57, col 35 to line 57, col 40 of module engine_expressions: 8241:24522
    2221:0   |||line 57, col 36 to line 57, col 36 of module engine_expressions: 8241
    2221:0   |||line 57, col 39 to line 57, col 39 of module engine_expressions: 8241
    2774:0 <Subtracted line 58, col 1 to line 58, col 10 of module engine_expressions>
    2221:0   line 58, col 15 to line 58, col 46 of module engine_expressions: 8241
    2221:0   |line 58, col 42 to line 58, col 46 of module engine_expressions: 15559
    2221:0   |line 58, col 24 to line 58, col 38 of module engine_expressions: 8241
    2775:0   ||line 58, col 24 to line 58, col 29 of module engine_expressions: 8241:23800
    2221:0   |||line 58, col 25 to line 58, col 25 of module engine_expressions: 8241
    2221:0   |||line 58, col 28 to line 58, col 28 of module engine_expressions: 8241
    2221:0   ||line 58, col 33 to line 58, col 38 of module engine_expressions: 8241
    2774:0 <Intersected line 59, col 1 to line 59, col 11 of module engine_expressions>
    2221:0   line 59, col 16 to line 59, col 54 of module engine_expressions: 8241
    2221:0   |line 59, col 46 to line 59, col 54 of module engine_expressions: 8437
    2221:0   |line 59, col 25 to line 59, col 42 of module engine_expressions: 8241
    2775:0   ||line 59, col 25 to line 59, col 30 of module engine_expressions: 8241:16678
    2221:0   |||line 59, col 26 to line 59, col 26 of module engine_expressions: 8241
    2221:0   |||line 59, col 29 to line 59, col 29 of module engine_expressions: 8241
    2221:0   ||line 59, col 37 to line 59, col 42 of module engine_expressions: 8241
    2774:0 <United line 60, col 1 to line 60, col 6 of module engine_expressions>
    2221:0   line 61, col 3 to line 62, col 57 of module engine_expressions: 8241
    2221:0   |line 61, col 6 to line 61, col 37 of module engine_expressions: 8241
    2221:0   ||line 61, col 6 to line 61, col 33 of module engine_expressions: 8241
    2221:0   |||line 61, col 18 to line 61, col 32 of module engine_expressions: 8241
    2221:0   ||||line 61, col 18 to line 61, col 23 of module engine_expressions: 8241
    2775:0   ||||line 61, col 30 to line 61, col 32 of module engine_expressions: 8241:16482
    2221:0   |||||line 61, col 31 to line 61, col 31 of module engine_expressions: 8241
    2221:0   |line 62, col 6 to line 62, col 57 of module engine_expressions: 8241
    2221:0   ||line 62, col 6 to line 62, col 53 of module engine_expressions: 8241
    2221:0   |||line 62, col 18 to line 62, col 52 of module engine_expressions: 8241
    2221:0   ||||line 62, col 18 to line 62, col 36 of module engine_expressions: 8241
    2221:0   |||||line 62, col 31 to line 62, col 35 of module engine_expressions: 8241
    2775:0   |||||line 62, col 25 to line 62, col 27 of module engine_expressions: 8241:16482
    2221:0   ||||||line 62, col 26 to line 62, col 26 of module engine_expressions: 8241
    2775:0   ||||line 62, col 43 to line 62, col 52 of module engine_expressions: 8241:20930
    2221:0   |||||line 62, col 44 to line 62, col 44 of module engine_expressions: 8241
    2221:0   |||||line 62, col 47 to line 62, col 51 of module engine_expressions: 8241
    2774:0 <Built line 63, col 1 to line 63, col 5 of module engine_expressions>
    2221:0   line 63, col 10 to line 63, col 61 of module engine_expressions: 8241
    2775:0   |line 63, col 10 to line 63, col 31 of module engine_expressions: 8241:16482
    2221:0   ||line 63, col 26 to line 63, col 30 of module engine_expressions: 16482
    2221:0   ||line 63, col 17 to line 63, col 20 of module engine_expressions: 8241
    2775:0   |line 63, col 35 to line 63, col 61 of module engine_expressions: 8241:16482
    2221:0   ||line 63, col 51 to line 63, col 60 of module engine_expressions: 16482
    2221:0   ||line 63, col 42 to line 63, col 45 of module engine_expressions: 8241
    2202:0 End of statistics.
    2199:0 14022 states generated, 8241 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 45.
    2268:0 The average outdegree of the complete state graph is 1 (minimum is 0, the maximum 2 and the 95th percentile is 1).
---*)
