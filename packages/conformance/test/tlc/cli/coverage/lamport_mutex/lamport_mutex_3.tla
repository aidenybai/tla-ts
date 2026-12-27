(*---
description: -coverage counts LamportMutex with a clock limit of 3. The spec uses EXCEPT, sequences, LET and a definition that overrides Nat.
source: tlaplus/Examples specifications/lamport_mutex/MCLamportMutex.tla
outcome: success
config: |
  CONSTANTS
    N = 2
    MaxNat = 7
    maxClock = 3
    Nat <- NatOverride
  INVARIANTS TypeOK BoundedNetwork Mutex
  SPECIFICATION Spec
  CONSTRAINT ClockConstraint
args:
  - -coverage
  - "9999"
includes:
  - MCLamportMutex.tla
  - LamportMutex.tla
---*)
---- MODULE lamport_mutex_3 ----
EXTENDS MCLamportMutex
====

(*--- recorded
all:
  exit: 0
  transcript: |-
    2190:0 Finished computing initial states: 1 distinct state generated at <date>.
    2193:0 Model checking completed. No error has been found.
      Estimates of the probability that TLC did not check all reachable states
      because two distinct states had the same fingerprint:
      calculated (optimistic):  val = 2.0E-15
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <network line 32, col 3 to line 32, col 9 of module LamportMutex>: 59
    2779:0 <req line 30, col 3 to line 30, col 5 of module LamportMutex>: 62
    2779:0 <crit line 33, col 3 to line 33, col 6 of module LamportMutex>: 3
    2779:0 <ack line 31, col 3 to line 31, col 5 of module LamportMutex>: 9
    2779:0 <clock line 29, col 3 to line 29, col 7 of module LamportMutex>: 9
    2773:0 <Init line 63, col 1 to line 63, col 4 of module LamportMutex>: 1:1
    2775:0   line 64, col 14 to line 64, col 31 of module LamportMutex: 1:2
    2221:0   |line 64, col 21 to line 64, col 24 of module LamportMutex: 1
    2775:0   line 65, col 12 to line 65, col 46 of module LamportMutex: 1:2
    2775:0   |line 65, col 28 to line 65, col 45 of module LamportMutex: 2:4
    2221:0   ||line 65, col 35 to line 65, col 38 of module LamportMutex: 2
    2221:0   |line 65, col 19 to line 65, col 22 of module LamportMutex: 1
    2775:0   line 66, col 12 to line 66, col 30 of module LamportMutex: 1:2
    2775:0   |line 66, col 28 to line 66, col 29 of module LamportMutex: 2:34
    2221:0   |line 66, col 19 to line 66, col 22 of module LamportMutex: 1
    2775:0   line 67, col 16 to line 67, col 54 of module LamportMutex: 1:2
    2775:0   |line 67, col 32 to line 67, col 53 of module LamportMutex: 2:4
    2221:0   ||line 67, col 48 to line 67, col 51 of module LamportMutex: 4
    2221:0   ||line 67, col 39 to line 67, col 42 of module LamportMutex: 2
    2221:0   |line 67, col 23 to line 67, col 26 of module LamportMutex: 1
    2221:0   line 68, col 6 to line 68, col 14 of module LamportMutex: 1
    2775:0   |line 68, col 13 to line 68, col 14 of module LamportMutex: 1:44
    2772:0 <Request line 90, col 1 to line 90, col 10 of module LamportMutex>: 35:110
    2221:0   line 91, col 6 to line 91, col 18 of module LamportMutex: 492
    2221:0   |line 91, col 6 to line 91, col 14 of module LamportMutex: 382
    2221:0   line 92, col 6 to line 92, col 42 of module LamportMutex: 110
    2221:0   line 93, col 6 to line 93, col 74 of module LamportMutex: 110
    2221:0   |line 93, col 17 to line 93, col 74 of module LamportMutex: 110
    2221:0   ||line 93, col 18 to line 93, col 24 of module LamportMutex: 110
    2221:0   ||line 93, col 33 to line 93, col 73 of module LamportMutex: 110
    2221:0   ||line 93, col 40 to line 93, col 73 of module LamportMutex: 110
    2775:0   |||line 85, col 3 to line 85, col 74 of module LamportMutex: 110:220
    2221:0   ||||line 85, col 19 to line 85, col 73 of module LamportMutex: 220
    2221:0   |||||line 85, col 22 to line 85, col 24 of module LamportMutex: 220
    2221:0   |||||line 85, col 31 to line 85, col 43 of module LamportMutex: 110
    2221:0   |||||line 85, col 50 to line 85, col 73 of module LamportMutex: 110
    2221:0   ||||line 85, col 10 to line 85, col 13 of module LamportMutex: 110
    2221:0   |||line 93, col 50 to line 93, col 50 of module LamportMutex: 110
    2221:0   |||line 93, col 53 to line 93, col 72 of module LamportMutex: 110
    2221:0   line 94, col 6 to line 94, col 35 of module LamportMutex: 110
    2221:0   |line 94, col 13 to line 94, col 35 of module LamportMutex: 110
    2221:0   ||line 94, col 14 to line 94, col 16 of module LamportMutex: 110
    2221:0   ||line 94, col 25 to line 94, col 34 of module LamportMutex: 110
    2775:0   ||line 94, col 32 to line 94, col 34 of module LamportMutex: 110:488
    2221:0   |||line 94, col 33 to line 94, col 33 of module LamportMutex: 110
    2221:0   line 95, col 6 to line 95, col 30 of module LamportMutex: 110
    2772:0 <ReceiveRequest line 100, col 1 to line 100, col 19 of module LamportMutex>: 25:80
    2221:0   line 101, col 6 to line 101, col 26 of module LamportMutex: 462
    2221:0   |line 101, col 6 to line 101, col 18 of module LamportMutex: 382
    2221:0   |line 101, col 22 to line 101, col 26 of module LamportMutex: 382
    2221:0   line 104, col 13 to line 104, col 26 of module LamportMutex: 263
    2221:0   |line 104, col 13 to line 104, col 18 of module LamportMutex: 183
    2221:0   line 105, col 13 to line 105, col 43 of module LamportMutex: 80
    2221:0   line 106, col 13 to line 106, col 80 of module LamportMutex: 80
    2221:0   |line 106, col 22 to line 106, col 80 of module LamportMutex: 80
    2221:0   ||line 106, col 23 to line 106, col 27 of module LamportMutex: 80
    2221:0   ||line 106, col 36 to line 106, col 79 of module LamportMutex: 80
    2221:0   ||line 106, col 43 to line 106, col 79 of module LamportMutex: 80
    2221:0   |||line 106, col 46 to line 106, col 57 of module LamportMutex: 80
    2221:0   |||line 106, col 64 to line 106, col 68 of module LamportMutex: 38
    2221:0   |||line 106, col 75 to line 106, col 79 of module LamportMutex: 42
    2221:0   line 107, col 13 to line 108, col 71 of module LamportMutex: 80
    2221:0   line 109, col 13 to line 109, col 35 of module LamportMutex: 80
    2772:0 <ReceiveAck line 114, col 1 to line 114, col 15 of module LamportMutex>: 41:48
    2221:0   line 115, col 6 to line 115, col 26 of module LamportMutex: 430
    2221:0   |line 115, col 6 to line 115, col 18 of module LamportMutex: 382
    2221:0   |line 115, col 22 to line 115, col 26 of module LamportMutex: 382
    2221:0   line 117, col 13 to line 117, col 26 of module LamportMutex: 231
    2221:0   |line 117, col 13 to line 117, col 18 of module LamportMutex: 183
    2221:0   line 118, col 13 to line 118, col 51 of module LamportMutex: 48
    2221:0   |line 118, col 20 to line 118, col 51 of module LamportMutex: 48
    2221:0   ||line 118, col 21 to line 118, col 23 of module LamportMutex: 48
    2221:0   ||line 118, col 32 to line 118, col 50 of module LamportMutex: 48
    2221:0   ||line 118, col 39 to line 118, col 50 of module LamportMutex: 48
    2775:0   |||line 118, col 48 to line 118, col 50 of module LamportMutex: 48:96
    2221:0   ||||line 118, col 49 to line 118, col 49 of module LamportMutex: 48
    2221:0   line 119, col 13 to line 119, col 57 of module LamportMutex: 48
    2221:0   line 120, col 13 to line 120, col 42 of module LamportMutex: 48
    2772:0 <Enter line 125, col 1 to line 125, col 8 of module LamportMutex>: 23:60
    2221:0   line 126, col 6 to line 126, col 18 of module LamportMutex: 442
    2221:0   |line 126, col 6 to line 126, col 11 of module LamportMutex: 382
    2221:0   |line 126, col 15 to line 126, col 18 of module LamportMutex: 382
    2221:0   line 77, col 6 to line 77, col 18 of module LamportMutex: 124
    2221:0   |line 77, col 6 to line 77, col 14 of module LamportMutex: 88
    2221:0   line 78, col 6 to line 78, col 26 of module LamportMutex: 16
    2221:0   |line 78, col 6 to line 78, col 14 of module LamportMutex: 88
    2221:0   |line 78, col 18 to line 78, col 26 of module LamportMutex: 88
    2221:0   line 79, col 6 to line 79, col 26 of module LamportMutex: 96
    2221:0   |line 79, col 6 to line 79, col 14 of module LamportMutex: 88
    2221:0   |line 79, col 18 to line 79, col 26 of module LamportMutex: 88
    2221:0   line 79, col 31 to line 79, col 35 of module LamportMutex: 8
    2221:0   |line 79, col 31 to line 79, col 31 of module LamportMutex: 18
    2221:0   |line 79, col 35 to line 79, col 35 of module LamportMutex: 18
    2221:0   line 127, col 34 to line 127, col 34 of module LamportMutex: 88
    2221:0   line 127, col 36 to line 127, col 36 of module LamportMutex: 88
    2221:0   line 127, col 15 to line 127, col 24 of module LamportMutex: 88
    2221:0   line 128, col 6 to line 128, col 28 of module LamportMutex: 60
    2221:0   |line 128, col 14 to line 128, col 28 of module LamportMutex: 60
    2221:0   ||line 128, col 14 to line 128, col 17 of module LamportMutex: 60
    2775:0   ||line 128, col 26 to line 128, col 28 of module LamportMutex: 60:666
    2221:0   |||line 128, col 27 to line 128, col 27 of module LamportMutex: 60
    2221:0   line 129, col 6 to line 129, col 43 of module LamportMutex: 60
    2772:0 <Exit line 134, col 1 to line 134, col 7 of module LamportMutex>: 25:30
    2221:0   line 135, col 6 to line 135, col 15 of module LamportMutex: 412
    2221:0   |line 135, col 6 to line 135, col 6 of module LamportMutex: 382
    2221:0   |line 135, col 12 to line 135, col 15 of module LamportMutex: 382
    2221:0   line 136, col 6 to line 136, col 23 of module LamportMutex: 30
    2221:0   line 137, col 6 to line 137, col 64 of module LamportMutex: 30
    2221:0   |line 137, col 17 to line 137, col 64 of module LamportMutex: 30
    2221:0   ||line 137, col 18 to line 137, col 24 of module LamportMutex: 30
    2221:0   ||line 137, col 33 to line 137, col 63 of module LamportMutex: 30
    2221:0   ||line 137, col 40 to line 137, col 63 of module LamportMutex: 30
    2775:0   |||line 85, col 3 to line 85, col 74 of module LamportMutex: 30:60
    2221:0   ||||line 85, col 19 to line 85, col 73 of module LamportMutex: 60
    2221:0   |||||line 85, col 22 to line 85, col 24 of module LamportMutex: 60
    2221:0   |||||line 85, col 31 to line 85, col 43 of module LamportMutex: 30
    2221:0   |||||line 85, col 50 to line 85, col 73 of module LamportMutex: 30
    2221:0   ||||line 85, col 10 to line 85, col 13 of module LamportMutex: 30
    2221:0   |||line 137, col 50 to line 137, col 50 of module LamportMutex: 30
    2221:0   |||line 137, col 53 to line 137, col 62 of module LamportMutex: 30
    2221:0   line 138, col 6 to line 138, col 36 of module LamportMutex: 30
    2221:0   line 139, col 6 to line 139, col 34 of module LamportMutex: 30
    2221:0   |line 139, col 13 to line 139, col 34 of module LamportMutex: 30
    2221:0   ||line 139, col 14 to line 139, col 16 of module LamportMutex: 30
    2221:0   ||line 139, col 25 to line 139, col 33 of module LamportMutex: 30
    2775:0   ||line 139, col 32 to line 139, col 33 of module LamportMutex: 30:92
    2221:0   line 140, col 6 to line 140, col 20 of module LamportMutex: 30
    2772:0 <ReceiveRelease line 145, col 1 to line 145, col 19 of module LamportMutex>: 41:55
    2221:0   line 146, col 6 to line 146, col 26 of module LamportMutex: 437
    2221:0   |line 146, col 6 to line 146, col 18 of module LamportMutex: 382
    2221:0   |line 146, col 22 to line 146, col 26 of module LamportMutex: 382
    2221:0   line 148, col 13 to line 148, col 26 of module LamportMutex: 238
    2221:0   |line 148, col 13 to line 148, col 18 of module LamportMutex: 183
    2221:0   line 149, col 13 to line 149, col 43 of module LamportMutex: 55
    2221:0   line 150, col 13 to line 150, col 57 of module LamportMutex: 55
    2221:0   line 151, col 13 to line 151, col 42 of module LamportMutex: 55
    2774:0 <TypeOK line 47, col 1 to line 47, col 6 of module LamportMutex>
    2221:0   line 49, col 3 to line 57, col 25 of module LamportMutex: 235
    2774:0 <BoundedNetwork line 177, col 1 to line 177, col 14 of module LamportMutex>
    2221:0   line 177, col 19 to line 177, col 59 of module LamportMutex: 235
    2221:0   |line 177, col 37 to line 177, col 59 of module LamportMutex: 940
    2221:0   |line 177, col 30 to line 177, col 33 of module LamportMutex: 235
    2774:0 <Mutex line 182, col 1 to line 182, col 5 of module LamportMutex>
    2221:0   line 182, col 10 to line 182, col 32 of module LamportMutex: 235
    2221:0   |line 182, col 28 to line 182, col 32 of module LamportMutex: 36
    2221:0   |line 182, col 21 to line 182, col 24 of module LamportMutex: 235
    2778:0 <ClockConstraint line 171, col 1 to line 171, col 15 of module LamportMutex>: 340:384
    2221:0   line 171, col 20 to line 171, col 55 of module LamportMutex: 384
    2221:0   |line 171, col 36 to line 171, col 55 of module LamportMutex: 746
    2221:0   |line 171, col 29 to line 171, col 32 of module LamportMutex: 384
    2202:0 End of statistics.
    2199:0 384 states generated, 191 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 22.
    2268:0 The average outdegree of the complete state graph is 1 (minimum is 0, the maximum 3 and the 95th percentile is 2).
---*)
