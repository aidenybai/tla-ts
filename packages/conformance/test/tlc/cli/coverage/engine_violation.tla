(*---
description: A violation that the typed tier finds stops the counts before the next element of x' \in S and before the next disjunct.
ref: tlc2/tool/ModelChecker.java#doNextCheckInvariants
outcome: safety-violation
config: |
  INIT Init
  NEXT Next
  INVARIANT Inv
args:
  - -coverage
  - "9999"
---*)
---- MODULE engine_violation ----
EXTENDS Naturals
VARIABLES x, y
Init == x \in 0..70 /\ y \in 0..70
Next == \/ x < 80 /\ x' = x + 1 /\ UNCHANGED y
        \/ y < 80 /\ y' \in {y + 1, x} /\ x' = x
        \/ x + y > 130 /\ x' = 0 /\ y' = 0
Inv == x < 78 \/ y # 77
====

(*--- recorded
all:
  exit: 12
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
    2269:0 Computed 4096 initial states...
    2190:0 Finished computing initial states: 5041 distinct states generated at <date>.
    2110:1 Invariant Inv is violated.
    2121:1 The behavior up to this point is:
    2217:4 1: <Initial predicate>
    /\ x = 70
    /\ y = 0
    2217:4 2: <Next line 17, col 12 to line 17, col 46 of module engine_violation>
    /\ x = 71
    /\ y = 0
    2217:4 3: <Next line 17, col 12 to line 17, col 46 of module engine_violation>
    /\ x = 72
    /\ y = 0
    2217:4 4: <Next line 17, col 12 to line 17, col 46 of module engine_violation>
    /\ x = 73
    /\ y = 0
    2217:4 5: <Next line 17, col 12 to line 17, col 46 of module engine_violation>
    /\ x = 74
    /\ y = 0
    2217:4 6: <Next line 17, col 12 to line 17, col 46 of module engine_violation>
    /\ x = 75
    /\ y = 0
    2217:4 7: <Next line 17, col 12 to line 17, col 46 of module engine_violation>
    /\ x = 76
    /\ y = 0
    2217:4 8: <Next line 17, col 12 to line 17, col 46 of module engine_violation>
    /\ x = 77
    /\ y = 0
    2217:4 9: <Next line 18, col 12 to line 18, col 48 of module engine_violation>
    /\ x = 77
    /\ y = 77
    2217:4 10: <Next line 17, col 12 to line 17, col 46 of module engine_violation>
    /\ x = 78
    /\ y = 77
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <x line 15, col 11 to line 15, col 11 of module engine_violation>: 83
    2779:0 <y line 15, col 14 to line 15, col 14 of module engine_violation>: 83
    2773:0 <Init line 16, col 1 to line 16, col 4 of module engine_violation>: 15123:15123
    2221:0   line 16, col 9 to line 16, col 19 of module engine_violation: 3
    2221:0   line 16, col 24 to line 16, col 34 of module engine_violation: 15123
    2221:0   |line 16, col 30 to line 16, col 34 of module engine_violation: 213
    2772:0 <Next line 17, col 1 to line 17, col 4 of module engine_violation (17 12 17 46)>: 591:6161
    2221:0   line 17, col 12 to line 17, col 17 of module engine_violation: 6160
    2221:0   |line 17, col 12 to line 17, col 12 of module engine_violation: 6161
    2221:0   line 17, col 22 to line 17, col 31 of module engine_violation: 6160
    2221:0   |line 17, col 27 to line 17, col 31 of module engine_violation: 6161
    2221:0   line 17, col 36 to line 17, col 46 of module engine_violation: 6160
    2772:0 <Next line 17, col 1 to line 17, col 4 of module engine_violation (18 12 18 48)>: 667:12212
    2221:0   line 18, col 12 to line 18, col 17 of module engine_violation: 6144
    2221:0   line 18, col 22 to line 18, col 38 of module engine_violation: 12212
    2775:0   |line 18, col 29 to line 18, col 38 of module engine_violation: 6144:18356
    2221:0   ||line 18, col 30 to line 18, col 34 of module engine_violation: 6144
    2221:0   ||line 18, col 37 to line 18, col 37 of module engine_violation: 6144
    2221:0   line 18, col 43 to line 18, col 48 of module engine_violation: 12212
    2772:0 <Next line 17, col 1 to line 17, col 4 of module engine_violation (19 12 19 42)>: 0:304
    2221:0   line 19, col 12 to line 19, col 22 of module engine_violation: 304
    2221:0   |line 19, col 12 to line 19, col 16 of module engine_violation: 6142
    2221:0   line 19, col 27 to line 19, col 32 of module engine_violation: 304
    2221:0   line 19, col 37 to line 19, col 42 of module engine_violation: 304
    2774:0 <Inv line 20, col 1 to line 20, col 3 of module engine_violation>
    2221:0   line 20, col 8 to line 20, col 23 of module engine_violation: 6299
    2221:0   |line 20, col 8 to line 20, col 13 of module engine_violation: 6299
    2221:0   |line 20, col 18 to line 20, col 23 of module engine_violation: 74
    2202:0 End of statistics.
    2199:0 23696 states generated, 6299 distinct states found, 155 states left on queue.
    2194:0 The depth of the complete state graph search is 10.
---*)
