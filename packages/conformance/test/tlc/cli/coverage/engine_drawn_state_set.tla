(*---
description: -coverage charges the elements that an invariant draws from a state's set to the expression that built the set.
ref: tlc2/value/impl/SetEnumValue.java#elements
outcome: success
config: |
  INIT Init
  NEXT Next
  INVARIANT Inv
args:
  - -coverage
  - "9999"
---*)
---- MODULE engine_drawn_state_set ----
EXTENDS Naturals
VARIABLES x, seen
Init == x \in 0..60 /\ seen \in {{i, 0} : i \in 0..60}
Next == \/ x < 200 /\ x' = x + 1 /\ seen' = {x, 0}
        \/ x' = (x + 1) % 61 /\ UNCHANGED seen
Inv == \A i \in seen : i <= 200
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
    2269:0 Computed 2048 initial states...
    2190:0 Finished computing initial states: 3721 distinct states generated at <date>.
    2193:0 Model checking completed. No error has been found.
      Estimates of the probability that TLC did not check all reachable states
      because two distinct states had the same fingerprint:
      calculated (optimistic):  val = 1.1E-11
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <seen line 15, col 14 to line 15, col 17 of module engine_drawn_state_set>: 150
    2779:0 <x line 15, col 11 to line 15, col 11 of module engine_drawn_state_set>: 223
    2773:0 <Init line 16, col 1 to line 16, col 4 of module engine_drawn_state_set>: 3721:3721
    2221:0   line 16, col 9 to line 16, col 19 of module engine_drawn_state_set: 1
    2221:0   line 16, col 24 to line 16, col 54 of module engine_drawn_state_set: 3721
    2775:0   |line 16, col 33 to line 16, col 54 of module engine_drawn_state_set: 61:3782
    2775:0   ||line 16, col 34 to line 16, col 39 of module engine_drawn_state_set: 3721:11102
    2221:0   |||line 16, col 35 to line 16, col 35 of module engine_drawn_state_set: 3721
    2221:0   ||line 16, col 49 to line 16, col 53 of module engine_drawn_state_set: 61
    2772:0 <Next line 17, col 1 to line 17, col 4 of module engine_drawn_state_set (17 12 17 50)>: 140:12339
    2221:0   line 17, col 12 to line 17, col 18 of module engine_drawn_state_set: 12339
    2221:0   |line 17, col 12 to line 17, col 12 of module engine_drawn_state_set: 12340
    2221:0   line 17, col 23 to line 17, col 32 of module engine_drawn_state_set: 12339
    2221:0   line 17, col 37 to line 17, col 50 of module engine_drawn_state_set: 12339
    2775:0   |line 17, col 45 to line 17, col 50 of module engine_drawn_state_set: 12339:25857
    2221:0   ||line 17, col 46 to line 17, col 46 of module engine_drawn_state_set: 12339
    2772:0 <Next line 17, col 1 to line 17, col 4 of module engine_drawn_state_set (18 12 18 46)>: 8479:12340
    2221:0   line 18, col 12 to line 18, col 28 of module engine_drawn_state_set: 12340
    2221:0   line 18, col 33 to line 18, col 46 of module engine_drawn_state_set: 12340
    2774:0 <Inv line 19, col 1 to line 19, col 3 of module engine_drawn_state_set>
    2221:0   line 19, col 8 to line 19, col 31 of module engine_drawn_state_set: 12340
    2221:0   |line 19, col 24 to line 19, col 31 of module engine_drawn_state_set: 24619
    2221:0   |line 19, col 17 to line 19, col 20 of module engine_drawn_state_set: 12340
    2202:0 End of statistics.
    2199:0 28400 states generated, 12340 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 202.
    2268:0 The average outdegree of the complete state graph is 1 (minimum is 0, the maximum 2 and the 95th percentile is 1).
---*)
