(*---
description: -coverage counts DieHarder up to a violated invariant.
source: tlaplus/Examples specifications/DieHard/MCDieHarder.tla
outcome: safety-violation
config: |
  CONSTANTS Goal     =  4
            Jug      <- MCJug
            Capacity <- MCCapacity
  SPECIFICATION Spec
  INVARIANTS TypeOK NotSolved
args:
  - -coverage
  - "9999"
includes:
  - MCDieHarder.tla
  - DieHarder.tla
---*)
---- MODULE die_hard ----
EXTENDS MCDieHarder
====

(*--- recorded
all:
  exit: 12
  transcript: |-
    2190:0 Finished computing initial states: 1 distinct state generated at <date>.
    2110:1 Invariant NotSolved is violated.
    2121:1 The behavior up to this point is:
    2217:4 1: <Initial predicate>
    contents = [j1 |-> 0, j2 |-> 0]
    2217:4 2: <FillJug("j2") line 56, col 16 to line 56, col 63 of module DieHarder>
    contents = [j1 |-> 0, j2 |-> 5]
    2217:4 3: <JugToJug("j2","j1") line 62, col 7 to line 63, col 59 of module DieHarder>
    contents = [j1 |-> 3, j2 |-> 2]
    2217:4 4: <EmptyJug("j1") line 58, col 16 to line 58, col 53 of module DieHarder>
    contents = [j1 |-> 0, j2 |-> 2]
    2217:4 5: <JugToJug("j2","j1") line 62, col 7 to line 63, col 59 of module DieHarder>
    contents = [j1 |-> 2, j2 |-> 0]
    2217:4 6: <FillJug("j2") line 56, col 16 to line 56, col 63 of module DieHarder>
    contents = [j1 |-> 2, j2 |-> 5]
    2217:4 7: <JugToJug("j2","j1") line 62, col 7 to line 63, col 59 of module DieHarder>
    contents = [j1 |-> 3, j2 |-> 4]
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <contents line 32, col 10 to line 32, col 17 of module DieHarder>: 12
    2773:0 <Init line 36, col 1 to line 36, col 4 of module DieHarder>: 3:3
    2221:0   line 36, col 9 to line 36, col 36 of module DieHarder: 3
    2775:0   |line 36, col 20 to line 36, col 36 of module DieHarder: 3:6
    2221:0   ||line 36, col 27 to line 36, col 29 of module DieHarder: 3
    2775:0   |||line 16, col 10 to line 16, col 21 of module MCDieHarder: 3:9
    2772:0 <FillJug line 56, col 1 to line 56, col 10 of module DieHarder>: 5:46
    2221:0   line 56, col 16 to line 56, col 63 of module DieHarder: 46
    2221:0   |line 56, col 28 to line 56, col 63 of module DieHarder: 46
    2221:0   ||line 56, col 29 to line 56, col 36 of module DieHarder: 46
    2221:0   ||line 56, col 45 to line 56, col 62 of module DieHarder: 46
    2221:0   ||line 56, col 52 to line 56, col 62 of module DieHarder: 46
    2221:0   |||line 56, col 52 to line 56, col 59 of module DieHarder: 46
    2221:0   ||||line 18, col 3 to line 19, col 39 of module MCDieHarder: 46
    2221:0   |||||line 18, col 20 to line 19, col 37 of module MCDieHarder: 46
    2221:0   ||||||line 18, col 25 to line 18, col 37 of module MCDieHarder: 46
    2221:0   ||||||line 19, col 25 to line 19, col 37 of module MCDieHarder: 22
    2221:0   |||||line 18, col 10 to line 18, col 14 of module MCDieHarder: 46
    2221:0   |||line 56, col 61 to line 56, col 61 of module DieHarder: 46
    2772:0 <EmptyJug line 58, col 1 to line 58, col 11 of module DieHarder>: 2:42
    2221:0   line 58, col 16 to line 58, col 53 of module DieHarder: 42
    2772:0 <JugToJug line 60, col 1 to line 60, col 14 of module DieHarder (62 7 63 59)>: 6:40
    2221:0   line 62, col 7 to line 63, col 59 of module DieHarder: 39
    2221:0   |line 62, col 19 to line 63, col 59 of module DieHarder: 40
    2221:0   ||line 62, col 20 to line 62, col 27 of module DieHarder: 40
    2221:0   ||line 62, col 36 to line 62, col 58 of module DieHarder: 40
    2221:0   ||line 62, col 43 to line 62, col 58 of module DieHarder: 40
    2221:0   |||line 62, col 47 to line 62, col 58 of module DieHarder: 40
    2221:0   ||||line 61, col 23 to line 61, col 63 of module DieHarder: 40
    2221:0   |||||line 26, col 13 to line 26, col 34 of module DieHarder: 40
    2221:0   ||||||line 26, col 16 to line 26, col 20 of module DieHarder: 40
    2221:0   ||||||line 26, col 27 to line 26, col 27 of module DieHarder: 18
    2221:0   ||||||line 26, col 34 to line 26, col 34 of module DieHarder: 22
    2221:0   |||||line 61, col 27 to line 61, col 37 of module DieHarder: 40
    2221:0   |||||line 61, col 40 to line 61, col 62 of module DieHarder: 40
    2221:0   ||||||line 61, col 40 to line 61, col 50 of module DieHarder: 40
    2221:0   |||||||line 61, col 40 to line 61, col 47 of module DieHarder: 40
    2221:0   ||||||||line 18, col 3 to line 19, col 39 of module MCDieHarder: 40
    2221:0   |||||||||line 18, col 20 to line 19, col 37 of module MCDieHarder: 40
    2221:0   ||||||||||line 18, col 25 to line 18, col 37 of module MCDieHarder: 40
    2221:0   ||||||||||line 19, col 25 to line 19, col 37 of module MCDieHarder: 22
    2221:0   |||||||||line 18, col 10 to line 18, col 14 of module MCDieHarder: 40
    2221:0   |||||||line 61, col 49 to line 61, col 49 of module DieHarder: 40
    2221:0   ||||||line 61, col 52 to line 61, col 62 of module DieHarder: 40
    2221:0   ||line 63, col 36 to line 63, col 58 of module DieHarder: 40
    2221:0   ||line 63, col 43 to line 63, col 58 of module DieHarder: 40
    2221:0   |||line 63, col 47 to line 63, col 58 of module DieHarder: 40
    2221:0   ||||line 61, col 23 to line 61, col 63 of module DieHarder: 40
    2221:0   |||||line 26, col 13 to line 26, col 34 of module DieHarder: 40
    2221:0   ||||||line 26, col 16 to line 26, col 20 of module DieHarder: 40
    2221:0   ||||||line 26, col 27 to line 26, col 27 of module DieHarder: 18
    2221:0   ||||||line 26, col 34 to line 26, col 34 of module DieHarder: 22
    2221:0   |||||line 61, col 27 to line 61, col 37 of module DieHarder: 40
    2221:0   |||||line 61, col 40 to line 61, col 62 of module DieHarder: 40
    2221:0   ||||||line 61, col 40 to line 61, col 50 of module DieHarder: 40
    2221:0   |||||||line 61, col 40 to line 61, col 47 of module DieHarder: 40
    2221:0   ||||||||line 18, col 3 to line 19, col 39 of module MCDieHarder: 40
    2221:0   |||||||||line 18, col 20 to line 19, col 37 of module MCDieHarder: 40
    2221:0   ||||||||||line 18, col 25 to line 18, col 37 of module MCDieHarder: 40
    2221:0   ||||||||||line 19, col 25 to line 19, col 37 of module MCDieHarder: 22
    2221:0   |||||||||line 18, col 10 to line 18, col 14 of module MCDieHarder: 40
    2221:0   |||||||line 61, col 49 to line 61, col 49 of module DieHarder: 40
    2221:0   ||||||line 61, col 52 to line 61, col 62 of module DieHarder: 40
    2774:0 <TypeOK line 34, col 1 to line 34, col 6 of module DieHarder>
    2221:0   line 34, col 11 to line 34, col 35 of module DieHarder: 14
    2774:0 <NotSolved line 85, col 1 to line 85, col 9 of module DieHarder>
    2221:0   line 85, col 14 to line 85, col 46 of module DieHarder: 14
    2221:0   |line 85, col 29 to line 85, col 46 of module DieHarder: 28
    2221:0   |line 85, col 23 to line 85, col 25 of module DieHarder: 14
    2775:0   ||line 16, col 10 to line 16, col 21 of module MCDieHarder: 14:42
    2202:0 End of statistics.
    2199:0 73 states generated, 14 distinct states found, 1 states left on queue.
    2194:0 The depth of the complete state graph search is 7.
---*)
