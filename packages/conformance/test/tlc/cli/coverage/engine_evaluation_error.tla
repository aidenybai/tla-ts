(*---
description: An evaluation error after many states prints the counts up to the error.
ref: tlc2/tool/ModelChecker.java#doNext
outcome: evaluation-failure
config: |
  INIT Init
  NEXT Next
  INVARIANT Inv
args:
  - -coverage
  - "9999"
---*)
---- MODULE engine_evaluation_error ----
EXTENDS Naturals
VARIABLES x, y
Init == x \in 0..70 /\ y \in 0..70
Next == \/ x < 90 /\ x' = x + 1 /\ UNCHANGED y
        \/ y < 90 /\ y' = y + 1 /\ x' = CASE x + y < 170 -> x
Inv == x < 200
====

(*--- recorded
all:
  exit: 75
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
    1000:1 TLC threw an unexpected exception.
    This was probably caused by an error in the spec or model.
    See the User Output or TLC Console for clues to what happened.
    The exception was a java.lang.RuntimeException
    : Attempted to evaluate a CASE with no conditions true.
    line 18, col 41 to line 18, col 61 of module engine_evaluation_error
    2121:1 The behavior up to this point is:
    2217:4 1: <Initial predicate>
    /\ x = 70
    /\ y = 70
    2217:4 2: <Next line 17, col 12 to line 17, col 46 of module engine_evaluation_error>
    /\ x = 71
    /\ y = 70
    2217:4 3: <Next line 17, col 12 to line 17, col 46 of module engine_evaluation_error>
    /\ x = 72
    /\ y = 70
    2217:4 4: <Next line 17, col 12 to line 17, col 46 of module engine_evaluation_error>
    /\ x = 73
    /\ y = 70
    2217:4 5: <Next line 17, col 12 to line 17, col 46 of module engine_evaluation_error>
    /\ x = 74
    /\ y = 70
    2217:4 6: <Next line 17, col 12 to line 17, col 46 of module engine_evaluation_error>
    /\ x = 75
    /\ y = 70
    2217:4 7: <Next line 17, col 12 to line 17, col 46 of module engine_evaluation_error>
    /\ x = 76
    /\ y = 70
    2217:4 8: <Next line 17, col 12 to line 17, col 46 of module engine_evaluation_error>
    /\ x = 77
    /\ y = 70
    2217:4 9: <Next line 17, col 12 to line 17, col 46 of module engine_evaluation_error>
    /\ x = 78
    /\ y = 70
    2217:4 10: <Next line 17, col 12 to line 17, col 46 of module engine_evaluation_error>
    /\ x = 79
    /\ y = 70
    2217:4 11: <Next line 17, col 12 to line 17, col 46 of module engine_evaluation_error>
    /\ x = 80
    /\ y = 70
    2217:4 12: <Next line 17, col 12 to line 17, col 46 of module engine_evaluation_error>
    /\ x = 81
    /\ y = 70
    2217:4 13: <Next line 17, col 12 to line 17, col 46 of module engine_evaluation_error>
    /\ x = 82
    /\ y = 70
    2217:4 14: <Next line 17, col 12 to line 17, col 46 of module engine_evaluation_error>
    /\ x = 83
    /\ y = 70
    2217:4 15: <Next line 17, col 12 to line 17, col 46 of module engine_evaluation_error>
    /\ x = 84
    /\ y = 70
    2217:4 16: <Next line 17, col 12 to line 17, col 46 of module engine_evaluation_error>
    /\ x = 85
    /\ y = 70
    2217:4 17: <Next line 17, col 12 to line 17, col 46 of module engine_evaluation_error>
    /\ x = 86
    /\ y = 70
    2217:4 18: <Next line 17, col 12 to line 17, col 46 of module engine_evaluation_error>
    /\ x = 87
    /\ y = 70
    2217:4 19: <Next line 17, col 12 to line 17, col 46 of module engine_evaluation_error>
    /\ x = 88
    /\ y = 70
    2217:4 20: <Next line 17, col 12 to line 17, col 46 of module engine_evaluation_error>
    /\ x = 89
    /\ y = 70
    2217:4 21: <Next line 17, col 12 to line 17, col 46 of module engine_evaluation_error>
    /\ x = 90
    /\ y = 70
    2217:4 22: <Next line 18, col 12 to line 18, col 61 of module engine_evaluation_error>
    /\ x = 90
    /\ y = 71
    2217:4 23: <Next line 18, col 12 to line 18, col 61 of module engine_evaluation_error>
    /\ x = 90
    /\ y = 72
    2217:4 24: <Next line 18, col 12 to line 18, col 61 of module engine_evaluation_error>
    /\ x = 90
    /\ y = 73
    2217:4 25: <Next line 18, col 12 to line 18, col 61 of module engine_evaluation_error>
    /\ x = 90
    /\ y = 74
    2217:4 26: <Next line 18, col 12 to line 18, col 61 of module engine_evaluation_error>
    /\ x = 90
    /\ y = 75
    2217:4 27: <Next line 18, col 12 to line 18, col 61 of module engine_evaluation_error>
    /\ x = 90
    /\ y = 76
    2217:4 28: <Next line 18, col 12 to line 18, col 61 of module engine_evaluation_error>
    /\ x = 90
    /\ y = 77
    2217:4 29: <Next line 18, col 12 to line 18, col 61 of module engine_evaluation_error>
    /\ x = 90
    /\ y = 78
    2217:4 30: <Next line 18, col 12 to line 18, col 61 of module engine_evaluation_error>
    /\ x = 90
    /\ y = 79
    2217:4 31: <Next line 18, col 12 to line 18, col 61 of module engine_evaluation_error>
    /\ x = 90
    /\ y = 80
    2103:1 The error occurred when TLC was evaluating the nested
    expressions at the following positions:
    0. Line 18, column 12 to line 18, column 61 in engine_evaluation_error
    1. Line 18, column 12 to line 18, column 31 in engine_evaluation_error
    2. Line 18, column 12 to line 18, column 17 in engine_evaluation_error
    3. Line 18, column 22 to line 18, column 31 in engine_evaluation_error
    4. Line 18, column 36 to line 18, column 61 in engine_evaluation_error
    5. Line 18, column 41 to line 18, column 61 in engine_evaluation_error
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <x line 15, col 11 to line 15, col 11 of module engine_evaluation_error>: 95
    2779:0 <y line 15, col 14 to line 15, col 14 of module engine_evaluation_error>: 95
    2773:0 <Init line 16, col 1 to line 16, col 4 of module engine_evaluation_error>: 15123:15123
    2221:0   line 16, col 9 to line 16, col 19 of module engine_evaluation_error: 3
    2221:0   line 16, col 24 to line 16, col 34 of module engine_evaluation_error: 15123
    2221:0   |line 16, col 30 to line 16, col 34 of module engine_evaluation_error: 213
    2772:0 <Next line 17, col 1 to line 17, col 4 of module engine_evaluation_error (17 12 17 46)>: 1420:8175
    2221:0   line 17, col 12 to line 17, col 17 of module engine_evaluation_error: 8175
    2221:0   |line 17, col 12 to line 17, col 12 of module engine_evaluation_error: 8277
    2221:0   line 17, col 22 to line 17, col 31 of module engine_evaluation_error: 8175
    2221:0   line 17, col 36 to line 17, col 46 of module engine_evaluation_error: 8175
    2772:0 <Next line 17, col 1 to line 17, col 4 of module engine_evaluation_error (18 12 18 61)>: 1765:8155
    2221:0   line 18, col 12 to line 18, col 17 of module engine_evaluation_error: 8155
    2221:0   |line 18, col 12 to line 18, col 12 of module engine_evaluation_error: 8237
    2221:0   line 18, col 22 to line 18, col 31 of module engine_evaluation_error: 8155
    2221:0   |line 18, col 27 to line 18, col 31 of module engine_evaluation_error: 8157
    2221:0   line 18, col 36 to line 18, col 61 of module engine_evaluation_error: 8155
    2221:0   |line 18, col 41 to line 18, col 61 of module engine_evaluation_error: 8157
    2221:0   ||line 18, col 46 to line 18, col 56 of module engine_evaluation_error: 8157
    2221:0   ||line 18, col 61 to line 18, col 61 of module engine_evaluation_error: 8155
    2774:0 <Inv line 19, col 1 to line 19, col 3 of module engine_evaluation_error>
    2221:0   line 19, col 8 to line 19, col 14 of module engine_evaluation_error: 8226
    2202:0 End of statistics.
    2199:0 21311 states generated, 8226 distinct states found, 10 states left on queue.
    2194:0 The depth of the complete state graph search is 31.
---*)
