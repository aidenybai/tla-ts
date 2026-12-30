(*---
description: A deadlock that the typed tier finds counts the deadlocked state's steps once.
ref: tlc2/tool/ModelChecker.java#doNext
outcome: deadlock
config: |
  INIT Init
  NEXT Next
  INVARIANT Inv
args:
  - -coverage
  - "9999"
---*)
---- MODULE engine_deadlock ----
EXTENDS Naturals
VARIABLES x, y
Init == x \in 0..70 /\ y \in 0..70
Next == \/ x < 90 /\ x' = x + 1 /\ UNCHANGED y
        \/ y < 90 /\ y' \in {y + 1} /\ x' = x
        \/ x + y > 160 /\ x + y < 180 /\ x' = 0 /\ y' = 0
Inv == x < 200
====

(*--- recorded
all:
  exit: 11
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
    2114:1 Deadlock reached.
    2121:1 The behavior up to this point is:
    2217:4 1: <Initial predicate>
    /\ x = 70
    /\ y = 70
    2217:4 2: <Next line 17, col 12 to line 17, col 46 of module engine_deadlock>
    /\ x = 71
    /\ y = 70
    2217:4 3: <Next line 17, col 12 to line 17, col 46 of module engine_deadlock>
    /\ x = 72
    /\ y = 70
    2217:4 4: <Next line 17, col 12 to line 17, col 46 of module engine_deadlock>
    /\ x = 73
    /\ y = 70
    2217:4 5: <Next line 17, col 12 to line 17, col 46 of module engine_deadlock>
    /\ x = 74
    /\ y = 70
    2217:4 6: <Next line 17, col 12 to line 17, col 46 of module engine_deadlock>
    /\ x = 75
    /\ y = 70
    2217:4 7: <Next line 17, col 12 to line 17, col 46 of module engine_deadlock>
    /\ x = 76
    /\ y = 70
    2217:4 8: <Next line 17, col 12 to line 17, col 46 of module engine_deadlock>
    /\ x = 77
    /\ y = 70
    2217:4 9: <Next line 17, col 12 to line 17, col 46 of module engine_deadlock>
    /\ x = 78
    /\ y = 70
    2217:4 10: <Next line 17, col 12 to line 17, col 46 of module engine_deadlock>
    /\ x = 79
    /\ y = 70
    2217:4 11: <Next line 17, col 12 to line 17, col 46 of module engine_deadlock>
    /\ x = 80
    /\ y = 70
    2217:4 12: <Next line 17, col 12 to line 17, col 46 of module engine_deadlock>
    /\ x = 81
    /\ y = 70
    2217:4 13: <Next line 17, col 12 to line 17, col 46 of module engine_deadlock>
    /\ x = 82
    /\ y = 70
    2217:4 14: <Next line 17, col 12 to line 17, col 46 of module engine_deadlock>
    /\ x = 83
    /\ y = 70
    2217:4 15: <Next line 17, col 12 to line 17, col 46 of module engine_deadlock>
    /\ x = 84
    /\ y = 70
    2217:4 16: <Next line 17, col 12 to line 17, col 46 of module engine_deadlock>
    /\ x = 85
    /\ y = 70
    2217:4 17: <Next line 17, col 12 to line 17, col 46 of module engine_deadlock>
    /\ x = 86
    /\ y = 70
    2217:4 18: <Next line 17, col 12 to line 17, col 46 of module engine_deadlock>
    /\ x = 87
    /\ y = 70
    2217:4 19: <Next line 17, col 12 to line 17, col 46 of module engine_deadlock>
    /\ x = 88
    /\ y = 70
    2217:4 20: <Next line 17, col 12 to line 17, col 46 of module engine_deadlock>
    /\ x = 89
    /\ y = 70
    2217:4 21: <Next line 17, col 12 to line 17, col 46 of module engine_deadlock>
    /\ x = 90
    /\ y = 70
    2217:4 22: <Next line 18, col 12 to line 18, col 45 of module engine_deadlock>
    /\ x = 90
    /\ y = 71
    2217:4 23: <Next line 18, col 12 to line 18, col 45 of module engine_deadlock>
    /\ x = 90
    /\ y = 72
    2217:4 24: <Next line 18, col 12 to line 18, col 45 of module engine_deadlock>
    /\ x = 90
    /\ y = 73
    2217:4 25: <Next line 18, col 12 to line 18, col 45 of module engine_deadlock>
    /\ x = 90
    /\ y = 74
    2217:4 26: <Next line 18, col 12 to line 18, col 45 of module engine_deadlock>
    /\ x = 90
    /\ y = 75
    2217:4 27: <Next line 18, col 12 to line 18, col 45 of module engine_deadlock>
    /\ x = 90
    /\ y = 76
    2217:4 28: <Next line 18, col 12 to line 18, col 45 of module engine_deadlock>
    /\ x = 90
    /\ y = 77
    2217:4 29: <Next line 18, col 12 to line 18, col 45 of module engine_deadlock>
    /\ x = 90
    /\ y = 78
    2217:4 30: <Next line 18, col 12 to line 18, col 45 of module engine_deadlock>
    /\ x = 90
    /\ y = 79
    2217:4 31: <Next line 18, col 12 to line 18, col 45 of module engine_deadlock>
    /\ x = 90
    /\ y = 80
    2217:4 32: <Next line 18, col 12 to line 18, col 45 of module engine_deadlock>
    /\ x = 90
    /\ y = 81
    2217:4 33: <Next line 18, col 12 to line 18, col 45 of module engine_deadlock>
    /\ x = 90
    /\ y = 82
    2217:4 34: <Next line 18, col 12 to line 18, col 45 of module engine_deadlock>
    /\ x = 90
    /\ y = 83
    2217:4 35: <Next line 18, col 12 to line 18, col 45 of module engine_deadlock>
    /\ x = 90
    /\ y = 84
    2217:4 36: <Next line 18, col 12 to line 18, col 45 of module engine_deadlock>
    /\ x = 90
    /\ y = 85
    2217:4 37: <Next line 18, col 12 to line 18, col 45 of module engine_deadlock>
    /\ x = 90
    /\ y = 86
    2217:4 38: <Next line 18, col 12 to line 18, col 45 of module engine_deadlock>
    /\ x = 90
    /\ y = 87
    2217:4 39: <Next line 18, col 12 to line 18, col 45 of module engine_deadlock>
    /\ x = 90
    /\ y = 88
    2217:4 40: <Next line 18, col 12 to line 18, col 45 of module engine_deadlock>
    /\ x = 90
    /\ y = 89
    2217:4 41: <Next line 18, col 12 to line 18, col 45 of module engine_deadlock>
    /\ x = 90
    /\ y = 90
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <x line 15, col 11 to line 15, col 11 of module engine_deadlock>: 95
    2779:0 <y line 15, col 14 to line 15, col 14 of module engine_deadlock>: 95
    2773:0 <Init line 16, col 1 to line 16, col 4 of module engine_deadlock>: 15123:15123
    2221:0   line 16, col 9 to line 16, col 19 of module engine_deadlock: 3
    2221:0   line 16, col 24 to line 16, col 34 of module engine_deadlock: 15123
    2221:0   |line 16, col 30 to line 16, col 34 of module engine_deadlock: 213
    2772:0 <Next line 17, col 1 to line 17, col 4 of module engine_deadlock (17 12 17 46)>: 1420:8230
    2221:0   line 17, col 12 to line 17, col 17 of module engine_deadlock: 8230
    2221:0   |line 17, col 12 to line 17, col 12 of module engine_deadlock: 8361
    2221:0   line 17, col 22 to line 17, col 31 of module engine_deadlock: 8230
    2221:0   line 17, col 36 to line 17, col 46 of module engine_deadlock: 8230
    2772:0 <Next line 17, col 1 to line 17, col 4 of module engine_deadlock (18 12 18 45)>: 1820:8230
    2221:0   line 18, col 12 to line 18, col 17 of module engine_deadlock: 8230
    2221:0   |line 18, col 12 to line 18, col 12 of module engine_deadlock: 8321
    2221:0   line 18, col 22 to line 18, col 35 of module engine_deadlock: 8230
    2775:0   |line 18, col 29 to line 18, col 35 of module engine_deadlock: 8230:16460
    2221:0   ||line 18, col 30 to line 18, col 34 of module engine_deadlock: 8230
    2221:0   line 18, col 40 to line 18, col 45 of module engine_deadlock: 8230
    2772:0 <Next line 17, col 1 to line 17, col 4 of module engine_deadlock (19 12 19 57)>: 0:209
    2221:0   line 19, col 12 to line 19, col 22 of module engine_deadlock: 209
    2221:0   |line 19, col 12 to line 19, col 16 of module engine_deadlock: 8281
    2221:0   line 19, col 27 to line 19, col 37 of module engine_deadlock: 209
    2221:0   |line 19, col 27 to line 19, col 31 of module engine_deadlock: 210
    2221:0   line 19, col 42 to line 19, col 47 of module engine_deadlock: 209
    2221:0   line 19, col 52 to line 19, col 57 of module engine_deadlock: 209
    2774:0 <Inv line 20, col 1 to line 20, col 3 of module engine_deadlock>
    2221:0   line 20, col 8 to line 20, col 14 of module engine_deadlock: 8281
    2202:0 End of statistics.
    2199:0 21630 states generated, 8281 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 41.
---*)
