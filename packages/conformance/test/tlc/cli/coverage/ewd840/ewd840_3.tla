(*---
description: -coverage counts EWD840 with a node count of 3. The spec uses EXCEPT, fair actions, a refinement through an instance and leads-to properties.
source: tlaplus/Examples specifications/ewd840/EWD840.tla
outcome: success
config: |
  CONSTANTS
      N = 3
  SPECIFICATION Spec
  CHECK_DEADLOCK FALSE
  INVARIANTS
      TypeOK
      TerminationDetection
      Inv
  PROPERTIES
      Liveness
      TDSpec
args:
  - -coverage
  - "9999"
includes:
  - EWD840.tla
  - SyncTerminationDetection.tla
---*)
---- MODULE ewd840_3 ----
EXTENDS EWD840
====

(*--- recorded
all:
  exit: 0
  transcript: |-
    2212:0 Implied-temporal checking--satisfiability problem has 2 branches.
    2269:0 Computed 2 initial states...
    2269:0 Computed 4 initial states...
    2269:0 Computed 8 initial states...
    2269:0 Computed 16 initial states...
    2269:0 Computed 32 initial states...
    2269:0 Computed 64 initial states...
    2269:0 Computed 128 initial states...
    2190:0 Finished computing initial states: 192 distinct states generated at <date>.
    2192:0 Checking 2 branches of temporal properties for the complete state space with 604 total distinct states at (<date>)
    2267:0 Finished checking temporal properties in <time> at <date>
    2193:0 Model checking completed. No error has been found.
      Estimates of the probability that TLC did not check all reachable states
      because two distinct states had the same fingerprint:
      calculated (optimistic):  val = 2.8E-14
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <tpos line 13, col 26 to line 13, col 29 of module EWD840>: 3
    2779:0 <active line 13, col 11 to line 13, col 16 of module EWD840>: 8
    2779:0 <tcolor line 13, col 32 to line 13, col 37 of module EWD840>: 1
    2779:0 <color line 13, col 19 to line 13, col 23 of module EWD840>: 8
    2773:0 <Init line 28, col 1 to line 28, col 4 of module EWD840>: 192:192
    2775:0   line 29, col 17 to line 29, col 33 of module EWD840: 1:24
    2221:0   |line 29, col 18 to line 29, col 21 of module EWD840: 1
    2221:0   |line 29, col 26 to line 29, col 32 of module EWD840: 1
    2775:0   line 30, col 16 to line 30, col 30 of module EWD840: 8:192
    2221:0   |line 30, col 17 to line 30, col 20 of module EWD840: 8
    2221:0   |line 30, col 25 to line 30, col 29 of module EWD840: 8
    2221:0   line 31, col 6 to line 31, col 18 of module EWD840: 64
    2221:0   line 32, col 6 to line 32, col 21 of module EWD840: 192
    2772:0 <InitiateProbe line 39, col 1 to line 39, col 13 of module EWD840>: 32:125
    2221:0   line 40, col 6 to line 40, col 13 of module EWD840: 420
    2221:0   |line 40, col 6 to line 40, col 9 of module EWD840: 331
    2221:0   line 41, col 6 to line 41, col 21 of module EWD840: 163
    2221:0   |line 41, col 6 to line 41, col 11 of module EWD840: 91
    2221:0   line 41, col 26 to line 41, col 43 of module EWD840: 144
    2221:0   |line 41, col 26 to line 41, col 33 of module EWD840: 91
    2221:0   line 42, col 6 to line 42, col 16 of module EWD840: 125
    2221:0   line 43, col 6 to line 43, col 22 of module EWD840: 125
    2221:0   line 44, col 6 to line 44, col 21 of module EWD840: 125
    2221:0   line 45, col 6 to line 45, col 43 of module EWD840: 125
    2772:0 <PassToken line 57, col 1 to line 57, col 12 of module EWD840>: 10:396
    2221:0   line 58, col 6 to line 58, col 13 of module EWD840: 880
    2221:0   |line 58, col 6 to line 58, col 9 of module EWD840: 662
    2221:0   |line 58, col 13 to line 58, col 13 of module EWD840: 662
    2221:0   line 59, col 6 to line 59, col 16 of module EWD840: 370
    2221:0   |line 59, col 8 to line 59, col 16 of module EWD840: 240
    2221:0   line 59, col 21 to line 59, col 38 of module EWD840: 362
    2221:0   |line 59, col 21 to line 59, col 28 of module EWD840: 240
    2221:0   line 59, col 43 to line 59, col 58 of module EWD840: 384
    2221:0   |line 59, col 43 to line 59, col 48 of module EWD840: 240
    2221:0   line 60, col 6 to line 60, col 16 of module EWD840: 396
    2221:0   line 61, col 6 to line 61, col 61 of module EWD840: 396
    2221:0   |line 61, col 16 to line 61, col 61 of module EWD840: 396
    2221:0   ||line 61, col 19 to line 61, col 36 of module EWD840: 396
    2221:0   ||line 61, col 56 to line 61, col 61 of module EWD840: 136
    2221:0   line 62, col 6 to line 62, col 21 of module EWD840: 396
    2221:0   line 63, col 6 to line 63, col 43 of module EWD840: 396
    2772:0 <SendMsg line 75, col 1 to line 75, col 10 of module EWD840>: 25:898
    2221:0   line 76, col 6 to line 76, col 14 of module EWD840: 449
    2221:0   |line 76, col 6 to line 76, col 11 of module EWD840: 993
    2221:0   |line 76, col 13 to line 76, col 13 of module EWD840: 993
    2221:0   line 78, col 9 to line 79, col 68 of module EWD840: 898
    2221:0   line 77, col 15 to line 77, col 24 of module EWD840: 449
    2221:0   line 80, col 6 to line 80, col 31 of module EWD840: 898
    2772:0 <Deactivate line 85, col 1 to line 85, col 13 of module EWD840>: 43:449
    2221:0   line 86, col 6 to line 86, col 14 of module EWD840: 449
    2221:0   |line 86, col 6 to line 86, col 11 of module EWD840: 993
    2221:0   |line 86, col 13 to line 86, col 13 of module EWD840: 993
    2221:0   line 87, col 6 to line 87, col 43 of module EWD840: 449
    2221:0   line 88, col 6 to line 88, col 38 of module EWD840: 449
    2774:0 <TypeOK line 18, col 1 to line 18, col 6 of module EWD840>
    2221:0   line 19, col 3 to line 22, col 21 of module EWD840: 302
    2774:0 <TerminationDetection line 123, col 1 to line 123, col 20 of module EWD840>
    2221:0   line 123, col 25 to line 123, col 57 of module EWD840: 302
    2221:0   |line 123, col 25 to line 123, col 43 of module EWD840: 302
    2221:0   ||line 120, col 3 to line 121, col 38 of module EWD840: 302
    2221:0   |||line 120, col 6 to line 120, col 33 of module EWD840: 302
    2221:0   ||||line 120, col 6 to line 120, col 13 of module EWD840: 302
    2221:0   ||||line 120, col 18 to line 120, col 33 of module EWD840: 82
    2221:0   |||line 121, col 6 to line 121, col 38 of module EWD840: 18
    2221:0   ||||line 121, col 6 to line 121, col 23 of module EWD840: 18
    2221:0   ||||line 121, col 28 to line 121, col 38 of module EWD840: 2
    2221:0   |line 123, col 48 to line 123, col 57 of module EWD840: 1
    2221:0   ||line 117, col 15 to line 117, col 41 of module EWD840: 1
    2221:0   |||line 117, col 31 to line 117, col 41 of module EWD840: 3
    2221:0   |||line 117, col 24 to line 117, col 27 of module EWD840: 1
    2774:0 <Inv line 153, col 1 to line 153, col 3 of module EWD840>
    2221:0   line 154, col 3 to line 156, col 26 of module EWD840: 302
    2221:0   |line 154, col 11 to line 154, col 49 of module EWD840: 302
    2221:0   ||line 154, col 27 to line 154, col 49 of module EWD840: 866
    2221:0   |||line 154, col 27 to line 154, col 34 of module EWD840: 866
    2221:0   |||line 154, col 39 to line 154, col 49 of module EWD840: 216
    2221:0   ||line 154, col 20 to line 154, col 23 of module EWD840: 302
    2221:0   |line 155, col 11 to line 155, col 49 of module EWD840: 104
    2221:0   ||line 155, col 32 to line 155, col 49 of module EWD840: 124
    2221:0   ||line 155, col 20 to line 155, col 28 of module EWD840: 104
    2221:0   |line 156, col 11 to line 156, col 26 of module EWD840: 32
    2774:0 <Action line 172, col 1 to line 172, col 39 of module EWD840>
    2221:0   line 172, col 1 to line 172, col 39 of module EWD840: 192
    2221:0   line 172, col 1 to line 172, col 39 of module EWD840: 192
    2221:0   line 28, col 6 to line 28, col 33 of module SyncTerminationDetection: 192
    2774:0 <Action line 172, col 1 to line 172, col 39 of module EWD840>
    2221:0   line 172, col 1 to line 172, col 39 of module EWD840: 192
    2221:0   |line 120, col 3 to line 121, col 38 of module EWD840: 192
    2221:0   ||line 120, col 6 to line 120, col 33 of module EWD840: 192
    2221:0   |||line 120, col 6 to line 120, col 13 of module EWD840: 192
    2221:0   |||line 120, col 18 to line 120, col 33 of module EWD840: 64
    2221:0   line 172, col 1 to line 172, col 39 of module EWD840: 192
    2221:0   line 172, col 1 to line 172, col 39 of module EWD840: 192
    2221:0   line 29, col 6 to line 29, col 48 of module SyncTerminationDetection: 192
    2221:0   |line 29, col 6 to line 29, col 24 of module SyncTerminationDetection: 192
    2221:0   |line 29, col 30 to line 29, col 48 of module SyncTerminationDetection: 192
    2221:0   ||line 29, col 31 to line 29, col 35 of module SyncTerminationDetection: 192
    2221:0   ||line 29, col 38 to line 29, col 47 of module SyncTerminationDetection: 192
    2221:0   |||line 21, col 15 to line 21, col 41 of module SyncTerminationDetection: 192
    2221:0   ||||line 21, col 31 to line 21, col 41 of module SyncTerminationDetection: 336
    2221:0   ||||line 21, col 24 to line 21, col 27 of module SyncTerminationDetection: 192
    2774:0 <Action line 172, col 1 to line 172, col 39 of module EWD840>
    2221:0   line 172, col 1 to line 172, col 39 of module EWD840: 3688
    2221:0   |line 120, col 3 to line 121, col 38 of module EWD840: 3688
    2221:0   ||line 120, col 6 to line 120, col 33 of module EWD840: 3688
    2221:0   |||line 120, col 6 to line 120, col 13 of module EWD840: 3688
    2221:0   |||line 120, col 18 to line 120, col 33 of module EWD840: 1021
    2221:0   ||line 121, col 6 to line 121, col 38 of module EWD840: 173
    2221:0   |||line 121, col 6 to line 121, col 23 of module EWD840: 173
    2221:0   |||line 121, col 28 to line 121, col 38 of module EWD840: 6
    2221:0   line 172, col 1 to line 172, col 39 of module EWD840: 8365
    2221:0   line 172, col 1 to line 172, col 39 of module EWD840: 2258
    2221:0   line 53, col 19 to line 53, col 29 of module SyncTerminationDetection: 1809
    2221:0   |line 53, col 20 to line 53, col 23 of module SyncTerminationDetection: 1809
    2221:0   ||line 48, col 3 to line 50, col 22 of module SyncTerminationDetection: 1809
    2221:0   |||line 48, col 6 to line 48, col 33 of module SyncTerminationDetection: 1809
    2221:0   ||||line 48, col 22 to line 48, col 33 of module SyncTerminationDetection: 4975
    2221:0   |||||line 32, col 3 to line 35, col 64 of module SyncTerminationDetection: 4975
    2221:0   ||||||line 32, col 6 to line 32, col 14 of module SyncTerminationDetection: 4975
    2221:0   ||||||line 33, col 6 to line 33, col 43 of module SyncTerminationDetection: 3099
    2221:0   ||||||line 35, col 6 to line 35, col 64 of module SyncTerminationDetection: 449
    2221:0   |||||||line 35, col 6 to line 35, col 25 of module SyncTerminationDetection: 449
    2221:0   |||||||line 35, col 31 to line 35, col 64 of module SyncTerminationDetection: 449
    2221:0   ||||||||line 35, col 32 to line 35, col 50 of module SyncTerminationDetection: 449
    2221:0   ||||||||line 35, col 53 to line 35, col 63 of module SyncTerminationDetection: 449
    2221:0   |||||||||line 35, col 53 to line 35, col 62 of module SyncTerminationDetection: 449
    2221:0   ||||||||||line 21, col 15 to line 21, col 41 of module SyncTerminationDetection: 449
    2221:0   |||||||||||line 21, col 31 to line 21, col 41 of module SyncTerminationDetection: 937
    2221:0   |||||||||||line 21, col 24 to line 21, col 27 of module SyncTerminationDetection: 449
    2221:0   |||||line 48, col 32 to line 48, col 32 of module SyncTerminationDetection: 4975
    2221:0   ||||line 48, col 15 to line 48, col 18 of module SyncTerminationDetection: 1809
    2221:0   |||line 49, col 6 to line 49, col 34 of module SyncTerminationDetection: 1360
    2221:0   ||||line 49, col 24 to line 49, col 34 of module SyncTerminationDetection: 4754
    2221:0   |||||line 38, col 3 to line 40, col 34 of module SyncTerminationDetection: 4754
    2221:0   ||||||line 38, col 6 to line 38, col 14 of module SyncTerminationDetection: 4754
    2221:0   ||||||line 39, col 6 to line 39, col 42 of module SyncTerminationDetection: 2376
    2221:0   ||||||line 40, col 6 to line 40, col 34 of module SyncTerminationDetection: 2576
    2221:0   |||||line 49, col 31 to line 49, col 31 of module SyncTerminationDetection: 4754
    2221:0   |||||line 49, col 33 to line 49, col 33 of module SyncTerminationDetection: 2376
    2221:0   ||||line 49, col 17 to line 49, col 20 of module SyncTerminationDetection: 1360
    2221:0   |||line 50, col 6 to line 50, col 22 of module SyncTerminationDetection: 72
    2221:0   ||||line 43, col 3 to line 45, col 21 of module SyncTerminationDetection: 72
    2221:0   |||||line 43, col 6 to line 43, col 15 of module SyncTerminationDetection: 72
    2221:0   ||||||line 21, col 15 to line 21, col 41 of module SyncTerminationDetection: 72
    2221:0   |||||||line 21, col 31 to line 21, col 41 of module SyncTerminationDetection: 216
    2221:0   |||||||line 21, col 24 to line 21, col 27 of module SyncTerminationDetection: 72
    2221:0   |||||line 44, col 6 to line 44, col 32 of module SyncTerminationDetection: 72
    2221:0   |||||line 45, col 6 to line 45, col 21 of module SyncTerminationDetection: 2
    2221:0   |line 53, col 26 to line 53, col 29 of module SyncTerminationDetection: 142
    2202:0 End of statistics.
    2199:0 2001 states generated, 302 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 9.
    2268:0 The average outdegree of the complete state graph is 0 (minimum is 0, the maximum 4 and the 95th percentile is 2).
---*)
