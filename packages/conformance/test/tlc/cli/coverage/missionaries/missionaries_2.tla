(*---
description: -coverage counts MissionariesAndCannibals with 2 of each, up to a violated invariant. The spec uses SUBSET, unions, LET and Cardinality.
source: tlaplus/Examples specifications/MissionariesAndCannibals/MissionariesAndCannibals.tla
outcome: safety-violation
config: |
  CONSTANTS
    Missionaries = {m1, m2}
    Cannibals = {c1, c2}
  INIT Init
  NEXT Next
  INVARIANTS TypeOK Solution
args:
  - -coverage
  - "9999"
includes:
  - MissionariesAndCannibals.tla
---*)
---- MODULE missionaries_2 ----
EXTENDS MissionariesAndCannibals
====

(*--- recorded
all:
  exit: 12
  transcript: |-
    2190:0 Finished computing initial states: 1 distinct state generated at <date>.
    2110:1 Invariant Solution is violated.
    2121:1 The behavior up to this point is:
    2217:4 1: <Initial predicate>
    /\ bank_of_boat = "E"
    /\ who_is_on_bank = [E |-> {m1, m2, c1, c2}, W |-> {}]
    2217:4 2: <Next line 188, col 9 to line 189, col 33 of module MissionariesAndCannibals>
    /\ bank_of_boat = "W"
    /\ who_is_on_bank = [E |-> {m2, c2}, W |-> {m1, c1}]
    2217:4 3: <Next line 188, col 9 to line 189, col 33 of module MissionariesAndCannibals>
    /\ bank_of_boat = "E"
    /\ who_is_on_bank = [E |-> {m1, m2, c2}, W |-> {c1}]
    2217:4 4: <Next line 188, col 9 to line 189, col 33 of module MissionariesAndCannibals>
    /\ bank_of_boat = "W"
    /\ who_is_on_bank = [E |-> {c2}, W |-> {m1, m2, c1}]
    2217:4 5: <Next line 188, col 9 to line 189, col 33 of module MissionariesAndCannibals>
    /\ bank_of_boat = "E"
    /\ who_is_on_bank = [E |-> {m1, c2}, W |-> {m2, c1}]
    2217:4 6: <Next line 188, col 9 to line 189, col 33 of module MissionariesAndCannibals>
    /\ bank_of_boat = "W"
    /\ who_is_on_bank = [E |-> {}, W |-> {m1, m2, c1, c2}]
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <bank_of_boat line 67, col 11 to line 67, col 22 of module MissionariesAndCannibals>: 2
    2779:0 <who_is_on_bank line 67, col 25 to line 67, col 38 of module MissionariesAndCannibals>: 10
    2773:0 <Init line 115, col 1 to line 115, col 4 of module MissionariesAndCannibals>: 3:3
    2221:0   line 116, col 12 to line 118, col 52 of module MissionariesAndCannibals: 3
    2775:0   |line 116, col 29 to line 118, col 52 of module MissionariesAndCannibals: 3:6
    2221:0   ||line 117, col 32 to line 118, col 50 of module MissionariesAndCannibals: 6
    2221:0   |||line 117, col 35 to line 117, col 41 of module MissionariesAndCannibals: 6
    2221:0   |||line 117, col 48 to line 117, col 74 of module MissionariesAndCannibals: 3
    2775:0   |||line 118, col 49 to line 118, col 50 of module MissionariesAndCannibals: 3:1
    2775:0   ||line 116, col 36 to line 116, col 44 of module MissionariesAndCannibals: 3:9
    2772:0 <Next line 188, col 1 to line 188, col 4 of module MissionariesAndCannibals>: 18:92
    2221:0   line 165, col 17 to line 165, col 40 of module MissionariesAndCannibals: 239
    2221:0   |line 165, col 17 to line 165, col 30 of module MissionariesAndCannibals: 160
    2221:0   |line 165, col 36 to line 165, col 40 of module MissionariesAndCannibals: 160
    2221:0   line 130, col 17 to line 130, col 37 of module MissionariesAndCannibals: 147
    2221:0   |line 130, col 17 to line 130, col 17 of module MissionariesAndCannibals: 113
    2221:0   |line 130, col 29 to line 130, col 37 of module MissionariesAndCannibals: 113
    2221:0   line 131, col 17 to line 131, col 81 of module MissionariesAndCannibals: 57
    2221:0   |line 131, col 17 to line 131, col 45 of module MissionariesAndCannibals: 112
    2221:0   |line 131, col 50 to line 131, col 81 of module MissionariesAndCannibals: 112
    2221:0   line 168, col 31 to line 168, col 41 of module MissionariesAndCannibals: 113
    2221:0   line 130, col 17 to line 130, col 37 of module MissionariesAndCannibals: 136
    2221:0   |line 130, col 17 to line 130, col 17 of module MissionariesAndCannibals: 119
    2221:0   |line 130, col 29 to line 130, col 37 of module MissionariesAndCannibals: 119
    2221:0   line 131, col 17 to line 131, col 81 of module MissionariesAndCannibals: 74
    2221:0   |line 131, col 17 to line 131, col 45 of module MissionariesAndCannibals: 119
    2221:0   |line 131, col 50 to line 131, col 81 of module MissionariesAndCannibals: 119
    2221:0   line 169, col 31 to line 169, col 42 of module MissionariesAndCannibals: 119
    2221:0   line 170, col 24 to line 170, col 51 of module MissionariesAndCannibals: 91
    2221:0   |line 170, col 40 to line 170, col 51 of module MissionariesAndCannibals: 92
    2221:0   line 171, col 24 to line 173, col 73 of module MissionariesAndCannibals: 91
    2775:0   |line 172, col 26 to line 173, col 73 of module MissionariesAndCannibals: 92:184
    2221:0   ||line 172, col 47 to line 173, col 72 of module MissionariesAndCannibals: 184
    2221:0   |||line 172, col 50 to line 172, col 54 of module MissionariesAndCannibals: 184
    2221:0   |||line 172, col 61 to line 172, col 71 of module MissionariesAndCannibals: 92
    2221:0   |||line 173, col 61 to line 173, col 72 of module MissionariesAndCannibals: 92
    2775:0   ||line 172, col 33 to line 172, col 41 of module MissionariesAndCannibals: 92:276
    2221:0   line 189, col 18 to line 189, col 18 of module MissionariesAndCannibals: 160
    2221:0   line 189, col 21 to line 189, col 32 of module MissionariesAndCannibals: 113
    2775:0   line 188, col 18 to line 188, col 52 of module MissionariesAndCannibals: 24:496
    2221:0   |line 188, col 25 to line 188, col 52 of module MissionariesAndCannibals: 24
    2774:0 <TypeOK line 95, col 1 to line 95, col 6 of module MissionariesAndCannibals>
    2221:0   line 95, col 11 to line 97, col 67 of module MissionariesAndCannibals: 19
    2774:0 <Solution line 220, col 1 to line 220, col 8 of module MissionariesAndCannibals>
    2221:0   line 220, col 13 to line 220, col 37 of module MissionariesAndCannibals: 19
    2202:0 End of statistics.
    2199:0 49 states generated, 19 distinct states found, 4 states left on queue.
    2194:0 The depth of the complete state graph search is 6.
---*)
