(*---
description: -coverage counts MissionariesAndCannibals with 3 of each, up to a violated invariant. The spec uses SUBSET, unions, LET and Cardinality.
source: tlaplus/Examples specifications/MissionariesAndCannibals/MissionariesAndCannibals.tla
outcome: safety-violation
config: |
  CONSTANTS
    Missionaries = {m1, m2, m3}
    Cannibals = {c1, c2, c3}
  INIT Init
  NEXT Next
  INVARIANTS TypeOK Solution
args:
  - -coverage
  - "9999"
includes:
  - MissionariesAndCannibals.tla
---*)
---- MODULE missionaries_3 ----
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
    /\ who_is_on_bank = [E |-> {m1, m2, m3, c1, c2, c3}, W |-> {}]
    2217:4 2: <Next line 188, col 9 to line 189, col 33 of module MissionariesAndCannibals>
    /\ bank_of_boat = "W"
    /\ who_is_on_bank = [E |-> {m2, m3, c2, c3}, W |-> {m1, c1}]
    2217:4 3: <Next line 188, col 9 to line 189, col 33 of module MissionariesAndCannibals>
    /\ bank_of_boat = "E"
    /\ who_is_on_bank = [E |-> {m1, m2, m3, c2, c3}, W |-> {c1}]
    2217:4 4: <Next line 188, col 9 to line 189, col 33 of module MissionariesAndCannibals>
    /\ bank_of_boat = "W"
    /\ who_is_on_bank = [E |-> {m1, m2, m3}, W |-> {c1, c2, c3}]
    2217:4 5: <Next line 188, col 9 to line 189, col 33 of module MissionariesAndCannibals>
    /\ bank_of_boat = "E"
    /\ who_is_on_bank = [E |-> {m1, m2, m3, c1}, W |-> {c2, c3}]
    2217:4 6: <Next line 188, col 9 to line 189, col 33 of module MissionariesAndCannibals>
    /\ bank_of_boat = "W"
    /\ who_is_on_bank = [E |-> {m3, c1}, W |-> {m1, m2, c2, c3}]
    2217:4 7: <Next line 188, col 9 to line 189, col 33 of module MissionariesAndCannibals>
    /\ bank_of_boat = "E"
    /\ who_is_on_bank = [E |-> {m1, m3, c1, c2}, W |-> {m2, c3}]
    2217:4 8: <Next line 188, col 9 to line 189, col 33 of module MissionariesAndCannibals>
    /\ bank_of_boat = "W"
    /\ who_is_on_bank = [E |-> {c1, c2}, W |-> {m1, m2, m3, c3}]
    2217:4 9: <Next line 188, col 9 to line 189, col 33 of module MissionariesAndCannibals>
    /\ bank_of_boat = "E"
    /\ who_is_on_bank = [E |-> {c1, c2, c3}, W |-> {m1, m2, m3}]
    2217:4 10: <Next line 188, col 9 to line 189, col 33 of module MissionariesAndCannibals>
    /\ bank_of_boat = "W"
    /\ who_is_on_bank = [E |-> {c3}, W |-> {m1, m2, m3, c1, c2}]
    2217:4 11: <Next line 188, col 9 to line 189, col 33 of module MissionariesAndCannibals>
    /\ bank_of_boat = "E"
    /\ who_is_on_bank = [E |-> {m1, c3}, W |-> {m2, m3, c1, c2}]
    2217:4 12: <Next line 188, col 9 to line 189, col 33 of module MissionariesAndCannibals>
    /\ bank_of_boat = "W"
    /\ who_is_on_bank = [E |-> {}, W |-> {m1, m2, m3, c1, c2, c3}]
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <bank_of_boat line 67, col 11 to line 67, col 22 of module MissionariesAndCannibals>: 2
    2779:0 <who_is_on_bank line 67, col 25 to line 67, col 38 of module MissionariesAndCannibals>: 32
    2773:0 <Init line 115, col 1 to line 115, col 4 of module MissionariesAndCannibals>: 3:3
    2221:0   line 116, col 12 to line 118, col 52 of module MissionariesAndCannibals: 3
    2775:0   |line 116, col 29 to line 118, col 52 of module MissionariesAndCannibals: 3:6
    2221:0   ||line 117, col 32 to line 118, col 50 of module MissionariesAndCannibals: 6
    2221:0   |||line 117, col 35 to line 117, col 41 of module MissionariesAndCannibals: 6
    2221:0   |||line 117, col 48 to line 117, col 74 of module MissionariesAndCannibals: 3
    2775:0   |||line 118, col 49 to line 118, col 50 of module MissionariesAndCannibals: 3:1
    2775:0   ||line 116, col 36 to line 116, col 44 of module MissionariesAndCannibals: 3:9
    2772:0 <Next line 188, col 1 to line 188, col 4 of module MissionariesAndCannibals>: 60:350
    2221:0   line 165, col 17 to line 165, col 40 of module MissionariesAndCannibals: 1476
    2221:0   |line 165, col 17 to line 165, col 30 of module MissionariesAndCannibals: 1146
    2221:0   |line 165, col 36 to line 165, col 40 of module MissionariesAndCannibals: 1146
    2221:0   line 130, col 17 to line 130, col 37 of module MissionariesAndCannibals: 720
    2221:0   |line 130, col 17 to line 130, col 17 of module MissionariesAndCannibals: 623
    2221:0   |line 130, col 29 to line 130, col 37 of module MissionariesAndCannibals: 623
    2221:0   line 131, col 17 to line 131, col 81 of module MissionariesAndCannibals: 252
    2221:0   |line 131, col 17 to line 131, col 45 of module MissionariesAndCannibals: 622
    2221:0   |line 131, col 50 to line 131, col 81 of module MissionariesAndCannibals: 622
    2221:0   line 168, col 31 to line 168, col 41 of module MissionariesAndCannibals: 623
    2221:0   line 130, col 17 to line 130, col 37 of module MissionariesAndCannibals: 608
    2221:0   |line 130, col 17 to line 130, col 17 of module MissionariesAndCannibals: 550
    2221:0   |line 130, col 29 to line 130, col 37 of module MissionariesAndCannibals: 550
    2221:0   line 131, col 17 to line 131, col 81 of module MissionariesAndCannibals: 291
    2221:0   |line 131, col 17 to line 131, col 45 of module MissionariesAndCannibals: 550
    2221:0   |line 131, col 50 to line 131, col 81 of module MissionariesAndCannibals: 550
    2221:0   line 169, col 31 to line 169, col 42 of module MissionariesAndCannibals: 550
    2221:0   line 170, col 24 to line 170, col 51 of module MissionariesAndCannibals: 349
    2221:0   |line 170, col 40 to line 170, col 51 of module MissionariesAndCannibals: 350
    2221:0   line 171, col 24 to line 173, col 73 of module MissionariesAndCannibals: 349
    2775:0   |line 172, col 26 to line 173, col 73 of module MissionariesAndCannibals: 350:700
    2221:0   ||line 172, col 47 to line 173, col 72 of module MissionariesAndCannibals: 700
    2221:0   |||line 172, col 50 to line 172, col 54 of module MissionariesAndCannibals: 700
    2221:0   |||line 172, col 61 to line 172, col 71 of module MissionariesAndCannibals: 350
    2221:0   |||line 173, col 61 to line 173, col 72 of module MissionariesAndCannibals: 350
    2775:0   ||line 172, col 33 to line 172, col 41 of module MissionariesAndCannibals: 350:1050
    2221:0   line 189, col 18 to line 189, col 18 of module MissionariesAndCannibals: 1146
    2221:0   line 189, col 21 to line 189, col 32 of module MissionariesAndCannibals: 623
    2775:0   line 188, col 18 to line 188, col 52 of module MissionariesAndCannibals: 71:2316
    2221:0   |line 188, col 25 to line 188, col 52 of module MissionariesAndCannibals: 71
    2774:0 <TypeOK line 95, col 1 to line 95, col 6 of module MissionariesAndCannibals>
    2221:0   line 95, col 11 to line 97, col 67 of module MissionariesAndCannibals: 61
    2774:0 <Solution line 220, col 1 to line 220, col 8 of module MissionariesAndCannibals>
    2221:0   line 220, col 13 to line 220, col 37 of module MissionariesAndCannibals: 61
    2202:0 End of statistics.
    2199:0 225 states generated, 61 distinct states found, 11 states left on queue.
    2194:0 The depth of the complete state graph search is 12.
---*)
