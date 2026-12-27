(*---
description: -coverage counts KeyValueStore under a SYMMETRY of its two transactions.
source: tlaplus/Examples specifications/KeyValueStore/MCKVS.tla
outcome: success
config: |
  CONSTANTS
    Key = {k1}
    Val = {v1, v2}
    TxId = {t1, t2}
    NoVal = NoVal
  SPECIFICATION Spec
  INVARIANTS TypeInvariant TxLifecycle
  SYMMETRY TxIdSymmetric
args:
  - -coverage
  - "9999"
includes:
  - MCKVS.tla
  - KeyValueStore.tla
---*)
---- MODULE key_value_store_symmetry ----
EXTENDS MCKVS
====

(*--- recorded
all:
  exit: 0
  transcript: |-
    2190:0 Finished computing initial states: 1 distinct state generated at <date>.
    2193:0 Model checking completed. No error has been found.
      Estimates of the probability that TLC did not check all reachable states
      because two distinct states had the same fingerprint:
      calculated (optimistic):  val = 5.8E-15
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <store line 13, col 13 to line 13, col 17 of module KeyValueStore>: 3
    2779:0 <missed line 17, col 13 to line 17, col 18 of module KeyValueStore>: 3
    2779:0 <tx line 14, col 13 to line 14, col 14 of module KeyValueStore>: 4
    2779:0 <written line 16, col 13 to line 16, col 19 of module KeyValueStore>: 4
    2779:0 <snapshotStore line 15, col 13 to line 15, col 25 of module KeyValueStore>: 9
    2773:0 <Init line 25, col 1 to line 25, col 4 of module KeyValueStore>: 1:1
    2775:0   line 26, col 16 to line 26, col 36 of module KeyValueStore: 1:1
    2221:0   |line 26, col 31 to line 26, col 35 of module KeyValueStore: 1
    2221:0   |line 26, col 23 to line 26, col 25 of module KeyValueStore: 1
    2775:0   line 27, col 8 to line 27, col 14 of module KeyValueStore: 1:7
    2775:0   line 29, col 9 to line 29, col 46 of module KeyValueStore: 1:2
    2775:0   |line 29, col 25 to line 29, col 45 of module KeyValueStore: 2:2
    2221:0   ||line 29, col 40 to line 29, col 44 of module KeyValueStore: 2
    2221:0   ||line 29, col 32 to line 29, col 34 of module KeyValueStore: 2
    2221:0   |line 29, col 16 to line 29, col 19 of module KeyValueStore: 1
    2775:0   line 30, col 18 to line 30, col 36 of module KeyValueStore: 1:2
    2775:0   |line 30, col 34 to line 30, col 35 of module KeyValueStore: 2:75
    2221:0   |line 30, col 25 to line 30, col 28 of module KeyValueStore: 1
    2221:0   line 31, col 8 to line 31, col 35 of module KeyValueStore: 1
    2775:0   |line 31, col 17 to line 31, col 35 of module KeyValueStore: 1:2
    2775:0   ||line 31, col 33 to line 31, col 34 of module KeyValueStore: 2:30
    2221:0   ||line 31, col 24 to line 31, col 27 of module KeyValueStore: 1
    2772:0 <OpenTx line 48, col 1 to line 48, col 9 of module KeyValueStore>: 24:36
    2221:0   line 49, col 8 to line 49, col 18 of module KeyValueStore: 306
    2221:0   |line 49, col 8 to line 49, col 8 of module KeyValueStore: 270
    2221:0   |line 49, col 17 to line 49, col 18 of module KeyValueStore: 270
    2221:0   line 50, col 8 to line 50, col 24 of module KeyValueStore: 36
    2221:0   |line 50, col 14 to line 50, col 24 of module KeyValueStore: 36
    2221:0   ||line 50, col 14 to line 50, col 15 of module KeyValueStore: 36
    2775:0   ||line 50, col 22 to line 50, col 24 of module KeyValueStore: 36:242
    2221:0   |||line 50, col 23 to line 50, col 23 of module KeyValueStore: 36
    2221:0   line 51, col 8 to line 51, col 59 of module KeyValueStore: 36
    2221:0   line 52, col 8 to line 52, col 43 of module KeyValueStore: 36
    2772:0 <Next line 94, col 1 to line 94, col 4 of module KeyValueStore (96 8 96 63)>: 19:156
    2221:0   line 55, col 8 to line 55, col 15 of module KeyValueStore: 624
    2221:0   |line 55, col 8 to line 55, col 8 of module KeyValueStore: 468
    2221:0   |line 55, col 14 to line 55, col 15 of module KeyValueStore: 468
    2221:0   line 56, col 8 to line 56, col 34 of module KeyValueStore: 624
    2221:0   |line 56, col 8 to line 56, col 26 of module KeyValueStore: 468
    2221:0   |line 56, col 30 to line 56, col 34 of module KeyValueStore: 468
    2221:0   line 57, col 8 to line 57, col 58 of module KeyValueStore: 156
    2221:0   line 58, col 8 to line 58, col 52 of module KeyValueStore: 156
    2221:0   |line 58, col 19 to line 58, col 52 of module KeyValueStore: 156
    2221:0   ||line 58, col 20 to line 58, col 26 of module KeyValueStore: 156
    2221:0   ||line 58, col 35 to line 58, col 51 of module KeyValueStore: 156
    2221:0   ||line 58, col 42 to line 58, col 51 of module KeyValueStore: 156
    2775:0   |||line 58, col 49 to line 58, col 51 of module KeyValueStore: 156:416
    2221:0   ||||line 58, col 50 to line 58, col 50 of module KeyValueStore: 156
    2221:0   line 59, col 8 to line 59, col 38 of module KeyValueStore: 156
    2221:0   line 96, col 56 to line 96, col 56 of module KeyValueStore: 468
    2221:0   line 96, col 59 to line 96, col 59 of module KeyValueStore: 468
    2221:0   line 96, col 62 to line 96, col 62 of module KeyValueStore: 156
    2221:0   line 96, col 46 to line 96, col 48 of module KeyValueStore: 234
    2221:0   line 96, col 31 to line 96, col 33 of module KeyValueStore: 234
    2221:0   line 96, col 17 to line 96, col 18 of module KeyValueStore: 135
    2772:0 <Next line 94, col 1 to line 94, col 4 of module KeyValueStore (97 8 97 66)>: 38:156
    2221:0   line 62, col 8 to line 62, col 15 of module KeyValueStore: 624
    2221:0   |line 62, col 8 to line 62, col 8 of module KeyValueStore: 468
    2221:0   |line 62, col 14 to line 62, col 15 of module KeyValueStore: 468
    2221:0   line 63, col 8 to line 63, col 44 of module KeyValueStore: 624
    2221:0   |line 63, col 8 to line 63, col 26 of module KeyValueStore: 468
    2221:0   |line 63, col 35 to line 63, col 44 of module KeyValueStore: 468
    2221:0   line 64, col 8 to line 64, col 58 of module KeyValueStore: 156
    2221:0   line 65, col 8 to line 65, col 52 of module KeyValueStore: 156
    2221:0   |line 65, col 19 to line 65, col 52 of module KeyValueStore: 156
    2221:0   ||line 65, col 20 to line 65, col 26 of module KeyValueStore: 156
    2221:0   ||line 65, col 35 to line 65, col 51 of module KeyValueStore: 156
    2221:0   ||line 65, col 42 to line 65, col 51 of module KeyValueStore: 156
    2775:0   |||line 65, col 49 to line 65, col 51 of module KeyValueStore: 156:296
    2221:0   ||||line 65, col 50 to line 65, col 50 of module KeyValueStore: 156
    2221:0   line 66, col 8 to line 66, col 38 of module KeyValueStore: 156
    2221:0   line 97, col 59 to line 97, col 59 of module KeyValueStore: 468
    2221:0   line 97, col 62 to line 97, col 62 of module KeyValueStore: 468
    2221:0   line 97, col 65 to line 97, col 65 of module KeyValueStore: 468
    2221:0   line 97, col 46 to line 97, col 48 of module KeyValueStore: 234
    2221:0   line 97, col 31 to line 97, col 33 of module KeyValueStore: 234
    2221:0   line 97, col 17 to line 97, col 18 of module KeyValueStore: 135
    2772:0 <Next line 94, col 1 to line 94, col 4 of module KeyValueStore (98 8 98 48)>: 33:156
    2221:0   line 69, col 8 to line 69, col 15 of module KeyValueStore: 390
    2221:0   |line 69, col 8 to line 69, col 8 of module KeyValueStore: 234
    2221:0   |line 69, col 14 to line 69, col 15 of module KeyValueStore: 234
    2221:0   line 70, col 8 to line 70, col 35 of module KeyValueStore: 390
    2221:0   |line 70, col 8 to line 70, col 26 of module KeyValueStore: 234
    2221:0   |line 70, col 31 to line 70, col 35 of module KeyValueStore: 234
    2221:0   line 71, col 8 to line 71, col 62 of module KeyValueStore: 156
    2221:0   line 72, col 8 to line 72, col 52 of module KeyValueStore: 156
    2221:0   |line 72, col 19 to line 72, col 52 of module KeyValueStore: 156
    2221:0   ||line 72, col 20 to line 72, col 26 of module KeyValueStore: 156
    2221:0   ||line 72, col 35 to line 72, col 51 of module KeyValueStore: 156
    2221:0   ||line 72, col 42 to line 72, col 51 of module KeyValueStore: 156
    2775:0   |||line 72, col 49 to line 72, col 51 of module KeyValueStore: 156:296
    2221:0   ||||line 72, col 50 to line 72, col 50 of module KeyValueStore: 156
    2221:0   line 73, col 8 to line 73, col 38 of module KeyValueStore: 156
    2221:0   line 98, col 44 to line 98, col 44 of module KeyValueStore: 234
    2221:0   line 98, col 47 to line 98, col 47 of module KeyValueStore: 234
    2221:0   line 98, col 31 to line 98, col 33 of module KeyValueStore: 234
    2221:0   line 98, col 17 to line 98, col 18 of module KeyValueStore: 135
    2772:0 <Next line 94, col 1 to line 94, col 4 of module KeyValueStore (99 8 99 34)>: 0:234
    2221:0   line 76, col 8 to line 76, col 15 of module KeyValueStore: 468
    2221:0   |line 76, col 8 to line 76, col 8 of module KeyValueStore: 234
    2221:0   |line 76, col 14 to line 76, col 15 of module KeyValueStore: 234
    2221:0   line 77, col 8 to line 77, col 21 of module KeyValueStore: 234
    2221:0   line 78, col 8 to line 78, col 75 of module KeyValueStore: 234
    2221:0   |line 78, col 25 to line 78, col 75 of module KeyValueStore: 234
    2221:0   ||line 78, col 26 to line 78, col 38 of module KeyValueStore: 234
    2221:0   ||line 78, col 47 to line 78, col 74 of module KeyValueStore: 234
    2775:0   ||line 78, col 54 to line 78, col 74 of module KeyValueStore: 234:234
    2221:0   |||line 78, col 69 to line 78, col 73 of module KeyValueStore: 234
    2221:0   |||line 78, col 61 to line 78, col 63 of module KeyValueStore: 234
    2221:0   line 79, col 8 to line 79, col 44 of module KeyValueStore: 234
    2221:0   line 80, col 8 to line 80, col 42 of module KeyValueStore: 234
    2221:0   line 81, col 8 to line 81, col 22 of module KeyValueStore: 234
    2221:0   line 99, col 33 to line 99, col 33 of module KeyValueStore: 234
    2221:0   line 99, col 17 to line 99, col 18 of module KeyValueStore: 135
    2772:0 <Next line 94, col 1 to line 94, col 4 of module KeyValueStore (100 8 100 31)>: 20:189
    2221:0   line 84, col 8 to line 84, col 15 of module KeyValueStore: 423
    2221:0   |line 84, col 8 to line 84, col 8 of module KeyValueStore: 234
    2221:0   |line 84, col 14 to line 84, col 15 of module KeyValueStore: 234
    2221:0   line 85, col 8 to line 85, col 37 of module KeyValueStore: 423
    2221:0   |line 85, col 8 to line 85, col 32 of module KeyValueStore: 234
    2221:0   |line 85, col 36 to line 85, col 37 of module KeyValueStore: 234
    2221:0   line 86, col 8 to line 87, col 82 of module KeyValueStore: 189
    2775:0   |line 87, col 9 to line 87, col 82 of module KeyValueStore: 189:189
    2221:0   ||line 87, col 24 to line 87, col 81 of module KeyValueStore: 189
    2221:0   |||line 87, col 27 to line 87, col 42 of module KeyValueStore: 189
    2221:0   |||line 87, col 49 to line 87, col 67 of module KeyValueStore: 108
    2221:0   |||line 87, col 74 to line 87, col 81 of module KeyValueStore: 81
    2221:0   ||line 87, col 16 to line 87, col 18 of module KeyValueStore: 189
    2221:0   line 88, col 8 to line 88, col 21 of module KeyValueStore: 189
    2221:0   line 89, col 8 to line 90, col 94 of module KeyValueStore: 189
    2775:0   |line 90, col 9 to line 90, col 94 of module KeyValueStore: 189:378
    2221:0   ||line 90, col 31 to line 90, col 93 of module KeyValueStore: 378
    2221:0   |||line 90, col 34 to line 90, col 48 of module KeyValueStore: 378
    2221:0   |||line 90, col 55 to line 90, col 85 of module KeyValueStore: 168
    2775:0   |||line 90, col 92 to line 90, col 93 of module KeyValueStore: 210:150
    2221:0   ||line 90, col 22 to line 90, col 25 of module KeyValueStore: 189
    2221:0   line 91, col 8 to line 91, col 75 of module KeyValueStore: 189
    2221:0   |line 91, col 25 to line 91, col 75 of module KeyValueStore: 189
    2221:0   ||line 91, col 26 to line 91, col 38 of module KeyValueStore: 189
    2221:0   ||line 91, col 47 to line 91, col 74 of module KeyValueStore: 189
    2775:0   ||line 91, col 54 to line 91, col 74 of module KeyValueStore: 189:189
    2221:0   |||line 91, col 69 to line 91, col 73 of module KeyValueStore: 189
    2221:0   |||line 91, col 61 to line 91, col 63 of module KeyValueStore: 189
    2221:0   line 92, col 8 to line 92, col 44 of module KeyValueStore: 189
    2221:0   |line 92, col 19 to line 92, col 44 of module KeyValueStore: 189
    2221:0   ||line 92, col 20 to line 92, col 26 of module KeyValueStore: 189
    2221:0   ||line 92, col 35 to line 92, col 43 of module KeyValueStore: 189
    2775:0   ||line 92, col 42 to line 92, col 43 of module KeyValueStore: 189:60
    2221:0   line 100, col 30 to line 100, col 30 of module KeyValueStore: 234
    2221:0   line 100, col 17 to line 100, col 18 of module KeyValueStore: 135
    2774:0 <TypeInvariant line 33, col 1 to line 33, col 13 of module KeyValueStore>
    2221:0   line 34, col 5 to line 38, col 38 of module KeyValueStore: 135
    2774:0 <TxLifecycle line 40, col 1 to line 40, col 11 of module KeyValueStore>
    2221:0   line 41, col 5 to line 46, col 25 of module KeyValueStore: 135
    2221:0   |line 41, col 8 to line 42, col 98 of module KeyValueStore: 135
    2221:0   ||line 42, col 9 to line 42, col 98 of module KeyValueStore: 234
    2221:0   |||line 42, col 24 to line 42, col 98 of module KeyValueStore: 234
    2221:0   ||||line 42, col 25 to line 42, col 78 of module KeyValueStore: 234
    2221:0   |||||line 42, col 25 to line 42, col 55 of module KeyValueStore: 234
    2221:0   |||||line 42, col 60 to line 42, col 78 of module KeyValueStore: 132
    2221:0   ||||line 42, col 84 to line 42, col 98 of module KeyValueStore: 30
    2221:0   |||line 42, col 18 to line 42, col 20 of module KeyValueStore: 234
    2221:0   ||line 41, col 17 to line 41, col 18 of module KeyValueStore: 135
    2221:0   |line 43, col 8 to line 46, col 25 of module KeyValueStore: 135
    2221:0   ||line 44, col 9 to line 46, col 25 of module KeyValueStore: 36
    2221:0   ||line 43, col 17 to line 43, col 25 of module KeyValueStore: 135
    2202:0 End of statistics.
    2199:0 928 states generated, 135 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 12.
    2268:0 The average outdegree of the complete state graph is 1 (minimum is 0, the maximum 4 and the 95th percentile is 3).
---*)
