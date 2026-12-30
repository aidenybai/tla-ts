(*---
description: -coverage doesn't count what a liveness check evaluates.
ref: tlc2/tool/liveness/LiveCheck.java#addNextState
outcome: liveness-violation
config: |
  SPECIFICATION Spec
  PROPERTY Reached
args:
  - -coverage
  - "9999"
---*)
---- MODULE engine_liveness ----
EXTENDS Naturals
VARIABLES x, y
Init == x \in 0..80 /\ y \in 0..70
Next == \/ x < 80 /\ x' = x + 1 /\ UNCHANGED y
        \/ y < 80 /\ y' = y + 1 /\ UNCHANGED x
        \/ x = 80 /\ y = 80 /\ x' = 65 /\ y' = 65
Spec == Init /\ [][Next]_<<x, y>> /\ WF_<<x, y>>(Next)
Reached == <>[](x > 67)
====

(*--- recorded
all:
  exit: 13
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
    2269:0 Computed 4096 initial states...
    2190:0 Finished computing initial states: 5751 distinct states generated at <date>.
    2192:0 Checking temporal properties for the complete state space with 6561 total distinct states at (<date>)
    2116:1 Temporal property Reached was violated.
    2264:1 The following behavior constitutes a counter-example:
    2217:4 1: <Initial predicate>
    /\ x = 65
    /\ y = 70
    2217:4 2: <Next line 17, col 12 to line 17, col 46 of module engine_liveness>
    /\ x = 65
    /\ y = 71
    2217:4 3: <Next line 17, col 12 to line 17, col 46 of module engine_liveness>
    /\ x = 65
    /\ y = 72
    2217:4 4: <Next line 17, col 12 to line 17, col 46 of module engine_liveness>
    /\ x = 65
    /\ y = 73
    2217:4 5: <Next line 17, col 12 to line 17, col 46 of module engine_liveness>
    /\ x = 65
    /\ y = 74
    2217:4 6: <Next line 17, col 12 to line 17, col 46 of module engine_liveness>
    /\ x = 65
    /\ y = 75
    2217:4 7: <Next line 17, col 12 to line 17, col 46 of module engine_liveness>
    /\ x = 65
    /\ y = 76
    2217:4 8: <Next line 17, col 12 to line 17, col 46 of module engine_liveness>
    /\ x = 65
    /\ y = 77
    2217:4 9: <Next line 17, col 12 to line 17, col 46 of module engine_liveness>
    /\ x = 65
    /\ y = 78
    2217:4 10: <Next line 17, col 12 to line 17, col 46 of module engine_liveness>
    /\ x = 65
    /\ y = 79
    2217:4 11: <Next line 17, col 12 to line 17, col 46 of module engine_liveness>
    /\ x = 65
    /\ y = 80
    2217:4 12: <Next line 16, col 12 to line 16, col 46 of module engine_liveness>
    /\ x = 66
    /\ y = 80
    2217:4 13: <Next line 16, col 12 to line 16, col 46 of module engine_liveness>
    /\ x = 67
    /\ y = 80
    2217:4 14: <Next line 16, col 12 to line 16, col 46 of module engine_liveness>
    /\ x = 68
    /\ y = 80
    2217:4 15: <Next line 16, col 12 to line 16, col 46 of module engine_liveness>
    /\ x = 69
    /\ y = 80
    2217:4 16: <Next line 16, col 12 to line 16, col 46 of module engine_liveness>
    /\ x = 70
    /\ y = 80
    2217:4 17: <Next line 16, col 12 to line 16, col 46 of module engine_liveness>
    /\ x = 71
    /\ y = 80
    2217:4 18: <Next line 16, col 12 to line 16, col 46 of module engine_liveness>
    /\ x = 72
    /\ y = 80
    2217:4 19: <Next line 16, col 12 to line 16, col 46 of module engine_liveness>
    /\ x = 73
    /\ y = 80
    2217:4 20: <Next line 16, col 12 to line 16, col 46 of module engine_liveness>
    /\ x = 74
    /\ y = 80
    2217:4 21: <Next line 16, col 12 to line 16, col 46 of module engine_liveness>
    /\ x = 75
    /\ y = 80
    2217:4 22: <Next line 16, col 12 to line 16, col 46 of module engine_liveness>
    /\ x = 76
    /\ y = 80
    2217:4 23: <Next line 16, col 12 to line 16, col 46 of module engine_liveness>
    /\ x = 77
    /\ y = 80
    2217:4 24: <Next line 16, col 12 to line 16, col 46 of module engine_liveness>
    /\ x = 78
    /\ y = 80
    2217:4 25: <Next line 16, col 12 to line 16, col 46 of module engine_liveness>
    /\ x = 79
    /\ y = 80
    2217:4 26: <Next line 16, col 12 to line 16, col 46 of module engine_liveness>
    /\ x = 80
    /\ y = 80
    2217:4 27: <Next line 18, col 12 to line 18, col 49 of module engine_liveness>
    /\ x = 65
    /\ y = 65
    2217:4 28: <Next line 17, col 12 to line 17, col 46 of module engine_liveness>
    /\ x = 65
    /\ y = 66
    2217:4 29: <Next line 17, col 12 to line 17, col 46 of module engine_liveness>
    /\ x = 65
    /\ y = 67
    2217:4 30: <Next line 17, col 12 to line 17, col 46 of module engine_liveness>
    /\ x = 65
    /\ y = 68
    2217:4 31: <Next line 17, col 12 to line 17, col 46 of module engine_liveness>
    /\ x = 65
    /\ y = 69
    2217:4 32: <Next line 17, col 12 to line 17, col 46 of module engine_liveness>
    /\ x = 65
    /\ y = 70
    2217:4 33: <Next line 17, col 12 to line 17, col 46 of module engine_liveness>
    /\ x = 65
    /\ y = 71
    2217:4 34: <Next line 17, col 12 to line 17, col 46 of module engine_liveness>
    /\ x = 65
    /\ y = 72
    2217:4 35: <Next line 17, col 12 to line 17, col 46 of module engine_liveness>
    /\ x = 65
    /\ y = 73
    2217:4 36: <Next line 17, col 12 to line 17, col 46 of module engine_liveness>
    /\ x = 65
    /\ y = 74
    2217:4 37: <Next line 17, col 12 to line 17, col 46 of module engine_liveness>
    /\ x = 65
    /\ y = 75
    2217:4 38: <Next line 17, col 12 to line 17, col 46 of module engine_liveness>
    /\ x = 65
    /\ y = 76
    2217:4 39: <Next line 17, col 12 to line 17, col 46 of module engine_liveness>
    /\ x = 65
    /\ y = 77
    2217:4 40: <Next line 17, col 12 to line 17, col 46 of module engine_liveness>
    /\ x = 65
    /\ y = 78
    2217:4 41: <Next line 17, col 12 to line 17, col 46 of module engine_liveness>
    /\ x = 65
    /\ y = 79
    2122:4 11: Back to state: <Next line 17, col 12 to line 17, col 46 of module engine_liveness>
    2267:0 Finished checking temporal properties in <time> at <date>
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <x line 14, col 11 to line 14, col 11 of module engine_liveness>: 84
    2779:0 <y line 14, col 14 to line 14, col 14 of module engine_liveness>: 10
    2773:0 <Init line 15, col 1 to line 15, col 4 of module engine_liveness>: 11502:11502
    2221:0   line 15, col 9 to line 15, col 19 of module engine_liveness: 2
    2221:0   line 15, col 24 to line 15, col 34 of module engine_liveness: 11502
    2221:0   |line 15, col 30 to line 15, col 34 of module engine_liveness: 162
    2772:0 <Next line 16, col 1 to line 16, col 4 of module engine_liveness (16 12 16 46)>: 0:6520
    2221:0   line 16, col 12 to line 16, col 17 of module engine_liveness: 6520
    2221:0   |line 16, col 12 to line 16, col 12 of module engine_liveness: 6602
    2221:0   line 16, col 22 to line 16, col 31 of module engine_liveness: 6520
    2221:0   line 16, col 36 to line 16, col 46 of module engine_liveness: 6520
    2772:0 <Next line 16, col 1 to line 16, col 4 of module engine_liveness (17 12 17 46)>: 810:6505
    2221:0   line 17, col 12 to line 17, col 17 of module engine_liveness: 6505
    2221:0   |line 17, col 12 to line 17, col 12 of module engine_liveness: 6587
    2221:0   line 17, col 22 to line 17, col 31 of module engine_liveness: 6505
    2221:0   line 17, col 36 to line 17, col 46 of module engine_liveness: 6505
    2772:0 <Next line 16, col 1 to line 16, col 4 of module engine_liveness (18 12 18 49)>: 0:2
    2221:0   line 18, col 12 to line 18, col 17 of module engine_liveness: 6564
    2221:0   |line 18, col 12 to line 18, col 12 of module engine_liveness: 6562
    2221:0   line 18, col 22 to line 18, col 27 of module engine_liveness: 84
    2221:0   |line 18, col 22 to line 18, col 22 of module engine_liveness: 82
    2221:0   line 18, col 32 to line 18, col 38 of module engine_liveness: 2
    2221:0   line 18, col 43 to line 18, col 49 of module engine_liveness: 2
    2202:0 End of statistics.
    2199:0 18712 states generated, 6561 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 11.
---*)
