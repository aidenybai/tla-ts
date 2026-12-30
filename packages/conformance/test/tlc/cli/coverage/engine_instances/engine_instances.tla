(*---
description: -coverage counts what an instance substitutes once for each expression of it that a predicate enters, and at each use in an action.
ref: tlc2/tool/coverage/CostModelCreator.java#preVisit
outcome: deadlock
includes:
  - Clock.tla
  - Meter.tla
config: |
  INIT Init
  NEXT Next
  INVARIANT Inv
args:
  - -coverage
  - "9999"
---*)
---- MODULE engine_instances ----
EXTENDS Naturals
VARIABLES x, y
Clock == INSTANCE Clock WITH time <- x, limit <- 60
Init == x \in 0..60 /\ y \in 0..90
Next == \/ x < 80 /\ Clock!Tick /\ UNCHANGED y
        \/ y < 100 /\ y' = y + 1 /\ UNCHANGED x
Inv == Clock!Bounded /\ Clock!Late /\ Clock!Doubled /\ Clock!Meter!Low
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
    2190:0 Finished computing initial states: 5551 distinct states generated at <date>.
    2114:1 Deadlock reached.
    2121:1 The behavior up to this point is:
    2217:4 1: <Initial predicate>
    /\ x = 60
    /\ y = 90
    2217:4 2: <Next line 21, col 12 to line 21, col 46 of module engine_instances>
    /\ x = 61
    /\ y = 90
    2217:4 3: <Next line 21, col 12 to line 21, col 46 of module engine_instances>
    /\ x = 62
    /\ y = 90
    2217:4 4: <Next line 21, col 12 to line 21, col 46 of module engine_instances>
    /\ x = 63
    /\ y = 90
    2217:4 5: <Next line 21, col 12 to line 21, col 46 of module engine_instances>
    /\ x = 64
    /\ y = 90
    2217:4 6: <Next line 21, col 12 to line 21, col 46 of module engine_instances>
    /\ x = 65
    /\ y = 90
    2217:4 7: <Next line 21, col 12 to line 21, col 46 of module engine_instances>
    /\ x = 66
    /\ y = 90
    2217:4 8: <Next line 21, col 12 to line 21, col 46 of module engine_instances>
    /\ x = 67
    /\ y = 90
    2217:4 9: <Next line 21, col 12 to line 21, col 46 of module engine_instances>
    /\ x = 68
    /\ y = 90
    2217:4 10: <Next line 21, col 12 to line 21, col 46 of module engine_instances>
    /\ x = 69
    /\ y = 90
    2217:4 11: <Next line 21, col 12 to line 21, col 46 of module engine_instances>
    /\ x = 70
    /\ y = 90
    2217:4 12: <Next line 21, col 12 to line 21, col 46 of module engine_instances>
    /\ x = 71
    /\ y = 90
    2217:4 13: <Next line 21, col 12 to line 21, col 46 of module engine_instances>
    /\ x = 72
    /\ y = 90
    2217:4 14: <Next line 21, col 12 to line 21, col 46 of module engine_instances>
    /\ x = 73
    /\ y = 90
    2217:4 15: <Next line 21, col 12 to line 21, col 46 of module engine_instances>
    /\ x = 74
    /\ y = 90
    2217:4 16: <Next line 21, col 12 to line 21, col 46 of module engine_instances>
    /\ x = 75
    /\ y = 90
    2217:4 17: <Next line 21, col 12 to line 21, col 46 of module engine_instances>
    /\ x = 76
    /\ y = 90
    2217:4 18: <Next line 21, col 12 to line 21, col 46 of module engine_instances>
    /\ x = 77
    /\ y = 90
    2217:4 19: <Next line 21, col 12 to line 21, col 46 of module engine_instances>
    /\ x = 78
    /\ y = 90
    2217:4 20: <Next line 21, col 12 to line 21, col 46 of module engine_instances>
    /\ x = 79
    /\ y = 90
    2217:4 21: <Next line 21, col 12 to line 21, col 46 of module engine_instances>
    /\ x = 80
    /\ y = 90
    2217:4 22: <Next line 22, col 12 to line 22, col 47 of module engine_instances>
    /\ x = 80
    /\ y = 91
    2217:4 23: <Next line 22, col 12 to line 22, col 47 of module engine_instances>
    /\ x = 80
    /\ y = 92
    2217:4 24: <Next line 22, col 12 to line 22, col 47 of module engine_instances>
    /\ x = 80
    /\ y = 93
    2217:4 25: <Next line 22, col 12 to line 22, col 47 of module engine_instances>
    /\ x = 80
    /\ y = 94
    2217:4 26: <Next line 22, col 12 to line 22, col 47 of module engine_instances>
    /\ x = 80
    /\ y = 95
    2217:4 27: <Next line 22, col 12 to line 22, col 47 of module engine_instances>
    /\ x = 80
    /\ y = 96
    2217:4 28: <Next line 22, col 12 to line 22, col 47 of module engine_instances>
    /\ x = 80
    /\ y = 97
    2217:4 29: <Next line 22, col 12 to line 22, col 47 of module engine_instances>
    /\ x = 80
    /\ y = 98
    2217:4 30: <Next line 22, col 12 to line 22, col 47 of module engine_instances>
    /\ x = 80
    /\ y = 99
    2217:4 31: <Next line 22, col 12 to line 22, col 47 of module engine_instances>
    /\ x = 80
    /\ y = 100
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <x line 18, col 11 to line 18, col 11 of module engine_instances>: 84
    2779:0 <y line 18, col 14 to line 18, col 14 of module engine_instances>: 106
    2773:0 <Init line 20, col 1 to line 20, col 4 of module engine_instances>: 16653:16653
    2221:0   line 20, col 9 to line 20, col 19 of module engine_instances: 3
    2221:0   line 20, col 24 to line 20, col 34 of module engine_instances: 16653
    2221:0   |line 20, col 30 to line 20, col 34 of module engine_instances: 183
    2772:0 <Next line 21, col 1 to line 21, col 4 of module engine_instances (21 12 21 46)>: 1820:8120
    2221:0   line 21, col 12 to line 21, col 17 of module engine_instances: 8120
    2221:0   |line 21, col 12 to line 21, col 12 of module engine_instances: 8241
    2221:0   line 19, col 38 to line 19, col 38 of module engine_instances: 24360
    2221:0   line 8, col 9 to line 8, col 45 of module Clock: 8120
    2221:0   line 21, col 36 to line 21, col 46 of module engine_instances: 8120
    2772:0 <Next line 21, col 1 to line 21, col 4 of module engine_instances (22 12 22 47)>: 810:8120
    2221:0   line 22, col 12 to line 22, col 18 of module engine_instances: 8120
    2221:0   |line 22, col 12 to line 22, col 12 of module engine_instances: 8201
    2221:0   line 22, col 23 to line 22, col 32 of module engine_instances: 8120
    2221:0   line 22, col 37 to line 22, col 47 of module engine_instances: 8120
    2774:0 <Inv line 23, col 1 to line 23, col 3 of module engine_instances>
    2221:0   line 23, col 8 to line 23, col 70 of module engine_instances: 8181
    2221:0   |line 23, col 8 to line 23, col 51 of module engine_instances: 8181
    2221:0   ||line 23, col 8 to line 23, col 34 of module engine_instances: 8181
    2221:0   |||line 23, col 8 to line 23, col 20 of module engine_instances: 8181
    2221:0   |||line 23, col 25 to line 23, col 34 of module engine_instances: 8181
    2221:0   ||||line 7, col 9 to line 7, col 36 of module Clock: 8181
    2221:0   |||||line 7, col 9 to line 7, col 16 of module Clock: 8181
    2221:0   |||||line 7, col 21 to line 7, col 36 of module Clock: 7575
    2221:0   ||line 23, col 39 to line 23, col 51 of module engine_instances: 8181
    2221:0   |line 23, col 56 to line 23, col 70 of module engine_instances: 8181
    2221:0   ||line 19, col 38 to line 19, col 38 of module engine_instances: 32724
    2221:0   ||line 5, col 41 to line 5, col 44 of module Clock: 8181
    2221:0   ||line 4, col 8 to line 4, col 30 of module Meter: 8181
    2202:0 End of statistics.
    2199:0 21731 states generated, 8181 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 31.
---*)
