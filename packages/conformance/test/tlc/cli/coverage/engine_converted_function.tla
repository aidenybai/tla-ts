(*---
description: -coverage charges a function over a listed domain for its conversion to a tuple.
ref: tlc2/value/impl/FcnRcdValue.java#toTuple
outcome: success
config: |
  INIT Init
  NEXT Next
  INVARIANT Inv
args:
  - -coverage
  - "9999"
---*)
---- MODULE engine_converted_function ----
EXTENDS Naturals
VARIABLES x, y
Init == x \in 0..60 /\ y \in 0..60
Next == \/ x < 90 /\ x' = x + 1 /\ UNCHANGED y
        \/ y < 90 /\ y' = y + 1 /\ UNCHANGED x
        \/ x' = y /\ y' = x
Inv == <<x, y>> # [i \in {1, 2} |-> x + y + 1]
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
      calculated (optimistic):  val = 9.0E-12
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <x line 15, col 11 to line 15, col 11 of module engine_converted_function>: 95
    2779:0 <y line 15, col 14 to line 15, col 14 of module engine_converted_function>: 95
    2773:0 <Init line 16, col 1 to line 16, col 4 of module engine_converted_function>: 3721:3721
    2221:0   line 16, col 9 to line 16, col 19 of module engine_converted_function: 1
    2221:0   line 16, col 24 to line 16, col 34 of module engine_converted_function: 3721
    2221:0   |line 16, col 30 to line 16, col 34 of module engine_converted_function: 61
    2772:0 <Next line 17, col 1 to line 17, col 4 of module engine_converted_function (17 12 17 46)>: 1830:8190
    2221:0   line 17, col 12 to line 17, col 17 of module engine_converted_function: 8190
    2221:0   |line 17, col 12 to line 17, col 12 of module engine_converted_function: 8281
    2221:0   line 17, col 22 to line 17, col 31 of module engine_converted_function: 8190
    2221:0   line 17, col 36 to line 17, col 46 of module engine_converted_function: 8190
    2772:0 <Next line 17, col 1 to line 17, col 4 of module engine_converted_function (18 12 18 46)>: 2730:8190
    2221:0   line 18, col 12 to line 18, col 17 of module engine_converted_function: 8190
    2221:0   |line 18, col 12 to line 18, col 12 of module engine_converted_function: 8281
    2221:0   line 18, col 22 to line 18, col 31 of module engine_converted_function: 8190
    2221:0   line 18, col 36 to line 18, col 46 of module engine_converted_function: 8190
    2772:0 <Next line 17, col 1 to line 17, col 4 of module engine_converted_function (19 12 19 27)>: 0:8281
    2221:0   line 19, col 12 to line 19, col 27 of module engine_converted_function: 8281
    2774:0 <Inv line 20, col 1 to line 20, col 3 of module engine_converted_function>
    2221:0   line 20, col 8 to line 20, col 46 of module engine_converted_function: 8281
    2221:0   |line 20, col 8 to line 20, col 15 of module engine_converted_function: 8281
    2775:0   |line 20, col 19 to line 20, col 46 of module engine_converted_function: 8281:33124
    2221:0   ||line 20, col 37 to line 20, col 45 of module engine_converted_function: 16562
    2775:0   ||line 20, col 26 to line 20, col 31 of module engine_converted_function: 8281:24843
    2202:0 End of statistics.
    2199:0 28382 states generated, 8281 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 61.
    2268:0 The average outdegree of the complete state graph is 1 (minimum is 0, the maximum 2 and the 95th percentile is 1).
---*)
