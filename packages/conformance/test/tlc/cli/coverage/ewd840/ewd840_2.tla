(*---
description: -coverage counts EWD840 with a node count of 2. The spec uses EXCEPT, fair actions, a refinement through an instance and leads-to properties.
source: tlaplus/Examples specifications/ewd840/EWD840.tla
outcome: success
config: |
  CONSTANTS
      N = 2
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
---- MODULE ewd840_2 ----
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
    2190:0 Finished computing initial states: 32 distinct states generated at <date>.
    2192:0 Checking 2 branches of temporal properties for the complete state space with 108 total distinct states at (<date>)
    2267:0 Finished checking temporal properties in <time> at <date>
    2193:0 Model checking completed. No error has been found.
      Estimates of the probability that TLC did not check all reachable states
      because two distinct states had the same fingerprint:
      calculated (optimistic):  val = 4.7E-16
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <tpos line 13, col 26 to line 13, col 29 of module EWD840>: 2
    2779:0 <active line 13, col 11 to line 13, col 16 of module EWD840>: 4
    2779:0 <tcolor line 13, col 32 to line 13, col 37 of module EWD840>: 1
    2779:0 <color line 13, col 19 to line 13, col 23 of module EWD840>: 4
    2773:0 <Init line 28, col 1 to line 28, col 4 of module EWD840>: 32:32
    2775:0   line 29, col 17 to line 29, col 33 of module EWD840: 1:8
    2221:0   |line 29, col 18 to line 29, col 21 of module EWD840: 1
    2221:0   |line 29, col 26 to line 29, col 32 of module EWD840: 1
    2775:0   line 30, col 16 to line 30, col 30 of module EWD840: 4:32
    2221:0   |line 30, col 17 to line 30, col 20 of module EWD840: 4
    2221:0   |line 30, col 25 to line 30, col 29 of module EWD840: 4
    2221:0   line 31, col 6 to line 31, col 18 of module EWD840: 16
    2221:0   line 32, col 6 to line 32, col 21 of module EWD840: 32
    2772:0 <InitiateProbe line 39, col 1 to line 39, col 13 of module EWD840>: 8:34
    2221:0   line 40, col 6 to line 40, col 13 of module EWD840: 88
    2221:0   |line 40, col 6 to line 40, col 9 of module EWD840: 64
    2221:0   line 41, col 6 to line 41, col 21 of module EWD840: 46
    2221:0   |line 41, col 6 to line 41, col 11 of module EWD840: 26
    2221:0   line 41, col 26 to line 41, col 43 of module EWD840: 40
    2221:0   |line 41, col 26 to line 41, col 33 of module EWD840: 26
    2221:0   line 42, col 6 to line 42, col 16 of module EWD840: 34
    2221:0   line 43, col 6 to line 43, col 22 of module EWD840: 34
    2221:0   line 44, col 6 to line 44, col 21 of module EWD840: 34
    2221:0   line 45, col 6 to line 45, col 43 of module EWD840: 34
    2772:0 <PassToken line 57, col 1 to line 57, col 12 of module EWD840>: 2:61
    2221:0   line 58, col 6 to line 58, col 13 of module EWD840: 98
    2221:0   |line 58, col 6 to line 58, col 9 of module EWD840: 64
    2221:0   |line 58, col 13 to line 58, col 13 of module EWD840: 64
    2221:0   line 59, col 6 to line 59, col 16 of module EWD840: 60
    2221:0   |line 59, col 8 to line 59, col 16 of module EWD840: 38
    2221:0   line 59, col 21 to line 59, col 38 of module EWD840: 57
    2221:0   |line 59, col 21 to line 59, col 28 of module EWD840: 38
    2221:0   line 59, col 43 to line 59, col 58 of module EWD840: 58
    2221:0   |line 59, col 43 to line 59, col 48 of module EWD840: 38
    2221:0   line 60, col 6 to line 60, col 16 of module EWD840: 61
    2221:0   line 61, col 6 to line 61, col 61 of module EWD840: 61
    2221:0   |line 61, col 16 to line 61, col 61 of module EWD840: 61
    2221:0   ||line 61, col 19 to line 61, col 36 of module EWD840: 61
    2221:0   ||line 61, col 56 to line 61, col 61 of module EWD840: 21
    2221:0   line 62, col 6 to line 62, col 21 of module EWD840: 61
    2221:0   line 63, col 6 to line 63, col 43 of module EWD840: 61
    2772:0 <SendMsg line 75, col 1 to line 75, col 10 of module EWD840>: 3:53
    2221:0   line 76, col 6 to line 76, col 14 of module EWD840: 53
    2221:0   |line 76, col 6 to line 76, col 11 of module EWD840: 128
    2221:0   |line 76, col 13 to line 76, col 13 of module EWD840: 128
    2221:0   line 77, col 6 to line 79, col 68 of module EWD840: 53
    2221:0   line 80, col 6 to line 80, col 31 of module EWD840: 53
    2772:0 <Deactivate line 85, col 1 to line 85, col 13 of module EWD840>: 9:53
    2221:0   line 86, col 6 to line 86, col 14 of module EWD840: 53
    2221:0   |line 86, col 6 to line 86, col 11 of module EWD840: 128
    2221:0   |line 86, col 13 to line 86, col 13 of module EWD840: 128
    2221:0   line 87, col 6 to line 87, col 43 of module EWD840: 53
    2221:0   line 88, col 6 to line 88, col 38 of module EWD840: 53
    2774:0 <TypeOK line 18, col 1 to line 18, col 6 of module EWD840>
    2221:0   line 19, col 3 to line 22, col 21 of module EWD840: 54
    2774:0 <TerminationDetection line 123, col 1 to line 123, col 20 of module EWD840>
    2221:0   line 123, col 25 to line 123, col 57 of module EWD840: 54
    2221:0   |line 123, col 25 to line 123, col 43 of module EWD840: 54
    2221:0   ||line 120, col 3 to line 121, col 38 of module EWD840: 54
    2221:0   |||line 120, col 6 to line 120, col 33 of module EWD840: 54
    2221:0   ||||line 120, col 6 to line 120, col 13 of module EWD840: 54
    2221:0   ||||line 120, col 18 to line 120, col 33 of module EWD840: 22
    2221:0   |||line 121, col 6 to line 121, col 38 of module EWD840: 6
    2221:0   ||||line 121, col 6 to line 121, col 23 of module EWD840: 6
    2221:0   ||||line 121, col 28 to line 121, col 38 of module EWD840: 2
    2221:0   |line 123, col 48 to line 123, col 57 of module EWD840: 1
    2221:0   ||line 117, col 15 to line 117, col 41 of module EWD840: 1
    2221:0   |||line 117, col 31 to line 117, col 41 of module EWD840: 2
    2221:0   |||line 117, col 24 to line 117, col 27 of module EWD840: 1
    2774:0 <Inv line 153, col 1 to line 153, col 3 of module EWD840>
    2221:0   line 154, col 3 to line 156, col 26 of module EWD840: 54
    2221:0   |line 154, col 11 to line 154, col 49 of module EWD840: 54
    2221:0   ||line 154, col 27 to line 154, col 49 of module EWD840: 108
    2221:0   |||line 154, col 27 to line 154, col 34 of module EWD840: 108
    2221:0   |||line 154, col 39 to line 154, col 49 of module EWD840: 22
    2221:0   ||line 154, col 20 to line 154, col 23 of module EWD840: 54
    2221:0   |line 155, col 11 to line 155, col 49 of module EWD840: 10
    2221:0   |line 156, col 11 to line 156, col 26 of module EWD840: 4
    2774:0 <Action line 172, col 1 to line 172, col 39 of module EWD840>
    2221:0   line 172, col 1 to line 172, col 39 of module EWD840: 32
    2221:0   line 172, col 1 to line 172, col 39 of module EWD840: 32
    2221:0   line 28, col 6 to line 28, col 33 of module SyncTerminationDetection: 32
    2774:0 <Action line 172, col 1 to line 172, col 39 of module EWD840>
    2221:0   line 172, col 1 to line 172, col 39 of module EWD840: 32
    2221:0   |line 120, col 3 to line 121, col 38 of module EWD840: 32
    2221:0   ||line 120, col 6 to line 120, col 33 of module EWD840: 32
    2221:0   |||line 120, col 6 to line 120, col 13 of module EWD840: 32
    2221:0   |||line 120, col 18 to line 120, col 33 of module EWD840: 16
    2221:0   line 172, col 1 to line 172, col 39 of module EWD840: 32
    2221:0   line 172, col 1 to line 172, col 39 of module EWD840: 32
    2221:0   line 29, col 6 to line 29, col 48 of module SyncTerminationDetection: 32
    2221:0   |line 29, col 6 to line 29, col 24 of module SyncTerminationDetection: 32
    2221:0   |line 29, col 30 to line 29, col 48 of module SyncTerminationDetection: 32
    2221:0   ||line 29, col 31 to line 29, col 35 of module SyncTerminationDetection: 32
    2221:0   ||line 29, col 38 to line 29, col 47 of module SyncTerminationDetection: 32
    2221:0   |||line 21, col 15 to line 21, col 41 of module SyncTerminationDetection: 32
    2221:0   ||||line 21, col 31 to line 21, col 41 of module SyncTerminationDetection: 48
    2221:0   ||||line 21, col 24 to line 21, col 27 of module SyncTerminationDetection: 32
    2774:0 <Action line 172, col 1 to line 172, col 39 of module EWD840>
    2221:0   line 172, col 1 to line 172, col 39 of module EWD840: 385
    2221:0   |line 120, col 3 to line 121, col 38 of module EWD840: 385
    2221:0   ||line 120, col 6 to line 120, col 33 of module EWD840: 385
    2221:0   |||line 120, col 6 to line 120, col 13 of module EWD840: 385
    2221:0   |||line 120, col 18 to line 120, col 33 of module EWD840: 175
    2221:0   ||line 121, col 6 to line 121, col 38 of module EWD840: 29
    2221:0   |||line 121, col 6 to line 121, col 23 of module EWD840: 29
    2221:0   |||line 121, col 28 to line 121, col 38 of module EWD840: 5
    2221:0   line 172, col 1 to line 172, col 39 of module EWD840: 669
    2221:0   line 172, col 1 to line 172, col 39 of module EWD840: 235
    2221:0   line 53, col 19 to line 53, col 29 of module SyncTerminationDetection: 182
    2221:0   |line 53, col 20 to line 53, col 23 of module SyncTerminationDetection: 182
    2221:0   ||line 48, col 3 to line 50, col 22 of module SyncTerminationDetection: 182
    2221:0   |||line 48, col 6 to line 48, col 33 of module SyncTerminationDetection: 182
    2221:0   ||||line 48, col 22 to line 48, col 33 of module SyncTerminationDetection: 337
    2221:0   |||||line 32, col 3 to line 35, col 64 of module SyncTerminationDetection: 337
    2221:0   ||||||line 32, col 6 to line 32, col 14 of module SyncTerminationDetection: 337
    2221:0   ||||||line 33, col 6 to line 33, col 43 of module SyncTerminationDetection: 213
    2221:0   ||||||line 35, col 6 to line 35, col 64 of module SyncTerminationDetection: 53
    2221:0   |||||||line 35, col 6 to line 35, col 25 of module SyncTerminationDetection: 53
    2221:0   |||||||line 35, col 31 to line 35, col 64 of module SyncTerminationDetection: 53
    2221:0   ||||||||line 35, col 32 to line 35, col 50 of module SyncTerminationDetection: 53
    2221:0   ||||||||line 35, col 53 to line 35, col 63 of module SyncTerminationDetection: 53
    2221:0   |||||||||line 35, col 53 to line 35, col 62 of module SyncTerminationDetection: 53
    2221:0   ||||||||||line 21, col 15 to line 21, col 41 of module SyncTerminationDetection: 53
    2221:0   |||||||||||line 21, col 31 to line 21, col 41 of module SyncTerminationDetection: 93
    2221:0   |||||||||||line 21, col 24 to line 21, col 27 of module SyncTerminationDetection: 53
    2221:0   |||||line 48, col 32 to line 48, col 32 of module SyncTerminationDetection: 337
    2221:0   ||||line 48, col 15 to line 48, col 18 of module SyncTerminationDetection: 182
    2221:0   |||line 49, col 6 to line 49, col 34 of module SyncTerminationDetection: 129
    2221:0   ||||line 49, col 24 to line 49, col 34 of module SyncTerminationDetection: 284
    2221:0   |||||line 38, col 3 to line 40, col 34 of module SyncTerminationDetection: 284
    2221:0   ||||||line 38, col 6 to line 38, col 14 of module SyncTerminationDetection: 284
    2221:0   ||||||line 39, col 6 to line 39, col 42 of module SyncTerminationDetection: 135
    2221:0   ||||||line 40, col 6 to line 40, col 34 of module SyncTerminationDetection: 212
    2221:0   |||||line 49, col 31 to line 49, col 31 of module SyncTerminationDetection: 284
    2221:0   |||||line 49, col 33 to line 49, col 33 of module SyncTerminationDetection: 135
    2221:0   ||||line 49, col 17 to line 49, col 20 of module SyncTerminationDetection: 129
    2221:0   |||line 50, col 6 to line 50, col 22 of module SyncTerminationDetection: 23
    2221:0   ||||line 43, col 3 to line 45, col 21 of module SyncTerminationDetection: 23
    2221:0   |||||line 43, col 6 to line 43, col 15 of module SyncTerminationDetection: 23
    2221:0   ||||||line 21, col 15 to line 21, col 41 of module SyncTerminationDetection: 23
    2221:0   |||||||line 21, col 31 to line 21, col 41 of module SyncTerminationDetection: 46
    2221:0   |||||||line 21, col 24 to line 21, col 27 of module SyncTerminationDetection: 23
    2221:0   |||||line 44, col 6 to line 44, col 32 of module SyncTerminationDetection: 23
    2221:0   |||||line 45, col 6 to line 45, col 21 of module SyncTerminationDetection: 2
    2221:0   |line 53, col 26 to line 53, col 29 of module SyncTerminationDetection: 44
    2202:0 End of statistics.
    2199:0 214 states generated, 54 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 6.
    2268:0 The average outdegree of the complete state graph is 0 (minimum is 0, the maximum 2 and the 95th percentile is 2).
---*)
