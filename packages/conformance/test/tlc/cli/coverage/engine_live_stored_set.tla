(*---
description: -coverage charges the elements that a liveness check draws from a state's set to the expression that built the set.
ref: tlc2/value/impl/SetEnumValue.java#elements
outcome: success
config: |
  SPECIFICATION Spec
  PROPERTY Reached
args:
  - -coverage
  - "9999"
---*)
---- MODULE engine_live_stored_set ----
EXTENDS Naturals
VARIABLES x, y, seen
Init == x \in 0..50 /\ y \in 0..50 /\ seen = {}
Next == \/ x < 60 /\ x' = x + 1 /\ seen' = {x, y} /\ UNCHANGED y
        \/ y < 60 /\ y' = y + 1 /\ seen' = {x} /\ UNCHANGED x
        \/ x = 60 /\ y = 60 /\ UNCHANGED <<x, y, seen>>
Spec == Init /\ [][Next]_<<x, y, seen>> /\ WF_<<x, y, seen>>(Next)
Reached == <>(\E i \in seen : i > 50)
====

(*--- recorded
all:
  exit: 0
  transcript: |-
    2212:0 Implied-temporal checking--satisfiability problem has 1 branches.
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
    2269:0 Computed 2048 initial states...
    2190:0 Finished computing initial states: 2601 distinct states generated at <date>.
    2192:0 Checking temporal properties for the complete state space with 9921 total distinct states at (<date>)
    2267:0 Finished checking temporal properties in <time> at <date>
    2193:0 Model checking completed. No error has been found.
      Estimates of the probability that TLC did not check all reachable states
      because two distinct states had the same fingerprint:
      calculated (optimistic):  val = 6.6E-12
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <seen line 14, col 17 to line 14, col 20 of module engine_live_stored_set>: 3133
    2779:0 <x line 14, col 11 to line 14, col 11 of module engine_live_stored_set>: 62
    2779:0 <y line 14, col 14 to line 14, col 14 of module engine_live_stored_set>: 62
    2773:0 <Init line 15, col 1 to line 15, col 4 of module engine_live_stored_set>: 2601:2601
    2221:0   line 15, col 9 to line 15, col 19 of module engine_live_stored_set: 1
    2221:0   line 15, col 24 to line 15, col 34 of module engine_live_stored_set: 51
    2221:0   line 15, col 39 to line 15, col 47 of module engine_live_stored_set: 2601
    2775:0   |line 15, col 46 to line 15, col 47 of module engine_live_stored_set: 2601:5202
    2772:0 <Next line 16, col 1 to line 16, col 4 of module engine_live_stored_set (16 12 16 64)>: 3660:9800
    2221:0   line 16, col 12 to line 16, col 17 of module engine_live_stored_set: 9800
    2221:0   |line 16, col 12 to line 16, col 12 of module engine_live_stored_set: 9921
    2221:0   line 16, col 22 to line 16, col 31 of module engine_live_stored_set: 9800
    2221:0   line 16, col 36 to line 16, col 49 of module engine_live_stored_set: 9800
    2775:0   |line 16, col 44 to line 16, col 49 of module engine_live_stored_set: 9800:39908
    2221:0   ||line 16, col 45 to line 16, col 45 of module engine_live_stored_set: 9800
    2221:0   ||line 16, col 48 to line 16, col 48 of module engine_live_stored_set: 9800
    2221:0   line 16, col 54 to line 16, col 64 of module engine_live_stored_set: 9800
    2772:0 <Next line 16, col 1 to line 16, col 4 of module engine_live_stored_set (17 12 17 61)>: 3660:9800
    2221:0   line 17, col 12 to line 17, col 17 of module engine_live_stored_set: 9800
    2221:0   |line 17, col 12 to line 17, col 12 of module engine_live_stored_set: 9921
    2221:0   line 17, col 22 to line 17, col 31 of module engine_live_stored_set: 9800
    2221:0   line 17, col 36 to line 17, col 46 of module engine_live_stored_set: 9800
    2775:0   |line 17, col 44 to line 17, col 46 of module engine_live_stored_set: 9800:26920
    2221:0   ||line 17, col 45 to line 17, col 45 of module engine_live_stored_set: 9800
    2221:0   line 17, col 51 to line 17, col 61 of module engine_live_stored_set: 9800
    2772:0 <Next line 16, col 1 to line 16, col 4 of module engine_live_stored_set (18 12 18 55)>: 0:2
    2221:0   line 18, col 12 to line 18, col 17 of module engine_live_stored_set: 9923
    2221:0   |line 18, col 12 to line 18, col 12 of module engine_live_stored_set: 9921
    2221:0   line 18, col 22 to line 18, col 27 of module engine_live_stored_set: 123
    2221:0   |line 18, col 22 to line 18, col 22 of module engine_live_stored_set: 121
    2221:0   line 18, col 32 to line 18, col 55 of module engine_live_stored_set: 2
    2202:0 End of statistics.
    2199:0 22203 states generated, 9921 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 21.
    2268:0 The average outdegree of the complete state graph is 1 (minimum is 0, the maximum 2 and the 95th percentile is 2).
---*)
