(*---
description: -coverage counts Disruptor with a limit on published values of 3. The spec uses an instance with a substitution, CHOOSE, set filters and fair actions.
source: tlaplus/Examples specifications/Disruptor/MCDisruptor_SPMC.tla
outcome: success
config: |
  SPECIFICATION Spec
  CONSTANTS
    MaxPublished = 3
    Writers = {w}
    Readers = {r1, r2}
    Size = 2
    NULL = NULL
  INVARIANTS TypeOk NoDataRaces
  PROPERTIES Liveliness
  CONSTRAINT StateConstraint
  CHECK_DEADLOCK FALSE
args:
  - -coverage
  - "9999"
includes:
  - MCDisruptor_SPMC.tla
  - Disruptor_SPMC.tla
  - RingBuffer.tla
---*)
---- MODULE disruptor_3 ----
EXTENDS MCDisruptor_SPMC
====

(*--- recorded
all:
  exit: 0
  transcript: |-
    2212:0 Implied-temporal checking--satisfiability problem has 1 branches.
    2190:0 Finished computing initial states: 1 distinct state generated at <date>.
    2192:0 Checking temporal properties for the complete state space with 88 total distinct states at (<date>)
    2267:0 Finished checking temporal properties in <time> at <date>
    2193:0 Model checking completed. No error has been found.
      Estimates of the probability that TLC did not check all reachable states
      because two distinct states had the same fingerprint:
      calculated (optimistic):  val = 4.6E-16
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <pc line 37, col 3 to line 37, col 4 of module Disruptor_SPMC>: 8
    2779:0 <consumed line 38, col 3 to line 38, col 10 of module Disruptor_SPMC>: 14
    2779:0 <ringbuffer line 34, col 3 to line 34, col 12 of module Disruptor_SPMC>: 34
    2779:0 <published line 35, col 3 to line 35, col 11 of module Disruptor_SPMC>: 4
    2779:0 <read line 36, col 3 to line 36, col 6 of module Disruptor_SPMC>: 14
    2773:0 <Init line 126, col 1 to line 126, col 4 of module Disruptor_SPMC>: 1:1
    2221:0   line 62, col 1 to line 62, col 48 of module Disruptor_SPMC: 3
    2221:0   line 62, col 1 to line 62, col 48 of module Disruptor_SPMC: 2
    2221:0   line 44, col 16 to line 48, col 3 of module RingBuffer: 1
    2775:0   |line 45, col 17 to line 45, col 48 of module RingBuffer: 1:2
    2221:0   ||line 45, col 43 to line 45, col 46 of module RingBuffer: 2
    2221:0   ||line 45, col 24 to line 45, col 37 of module RingBuffer: 1
    2775:0   |line 46, col 17 to line 46, col 48 of module RingBuffer: 1:2
    2775:0   ||line 46, col 43 to line 46, col 44 of module RingBuffer: 2:36
    2221:0   ||line 46, col 24 to line 46, col 37 of module RingBuffer: 1
    2775:0   |line 47, col 17 to line 47, col 48 of module RingBuffer: 1:2
    2775:0   ||line 47, col 43 to line 47, col 44 of module RingBuffer: 2:12
    2221:0   ||line 47, col 24 to line 47, col 37 of module RingBuffer: 1
    2221:0   line 128, col 6 to line 128, col 19 of module Disruptor_SPMC: 1
    2775:0   line 129, col 18 to line 129, col 61 of module Disruptor_SPMC: 1:2
    2221:0   |line 129, col 53 to line 129, col 54 of module Disruptor_SPMC: 2
    2221:0   |line 129, col 26 to line 129, col 32 of module Disruptor_SPMC: 1
    2775:0   line 130, col 18 to line 130, col 61 of module Disruptor_SPMC: 1:2
    2221:0   |line 130, col 53 to line 130, col 57 of module Disruptor_SPMC: 2
    2221:0   |line 130, col 26 to line 130, col 32 of module Disruptor_SPMC: 1
    2221:0   line 131, col 6 to line 131, col 61 of module Disruptor_SPMC: 1
    2775:0   |line 131, col 18 to line 131, col 61 of module Disruptor_SPMC: 1:3
    2221:0   ||line 131, col 53 to line 131, col 59 of module Disruptor_SPMC: 3
    2221:0   ||line 131, col 26 to line 131, col 47 of module Disruptor_SPMC: 1
    2772:0 <BeginWrite line 74, col 1 to line 74, col 18 of module Disruptor_SPMC (81 5 84 48)>: 8:28
    2221:0   line 81, col 8 to line 81, col 30 of module Disruptor_SPMC: 28
    2221:0   |line 81, col 8 to line 81, col 15 of module Disruptor_SPMC: 88
    2221:0   ||line 78, col 17 to line 78, col 31 of module Disruptor_SPMC: 88
    2221:0   |||line 68, col 3 to line 68, col 64 of module Disruptor_SPMC: 88
    2221:0   ||||line 68, col 32 to line 68, col 64 of module Disruptor_SPMC: 88
    2221:0   |||||line 68, col 51 to line 68, col 64 of module Disruptor_SPMC: 176
    2221:0   |||||line 68, col 41 to line 68, col 47 of module Disruptor_SPMC: 88
    2221:0   ||||line 68, col 18 to line 68, col 28 of module Disruptor_SPMC: 88
    2775:0   |||||line 65, col 3 to line 65, col 28 of module Disruptor_SPMC: 88:88
    2221:0   ||||||line 65, col 5 to line 65, col 8 of module Disruptor_SPMC: 176
    2221:0   ||||||line 65, col 18 to line 65, col 26 of module Disruptor_SPMC: 88
    2221:0   |||||line 68, col 24 to line 68, col 27 of module Disruptor_SPMC: 88
    2221:0   |line 81, col 20 to line 81, col 30 of module Disruptor_SPMC: 88
    2221:0   line 59, col 6 to line 59, col 17 of module Disruptor_SPMC: 84
    2221:0   |line 59, col 6 to line 59, col 10 of module Disruptor_SPMC: 56
    2221:0   |line 59, col 14 to line 59, col 17 of module Disruptor_SPMC: 56
    2221:0   line 60, col 6 to line 60, col 36 of module Disruptor_SPMC: 28
    2221:0   line 82, col 19 to line 82, col 24 of module Disruptor_SPMC: 56
    2221:0   line 82, col 27 to line 82, col 33 of module Disruptor_SPMC: 56
    2221:0   line 82, col 36 to line 82, col 41 of module Disruptor_SPMC: 28
    2221:0   line 59, col 3 to line 63, col 3 of module RingBuffer: 28
    2221:0   |line 59, col 17 to line 63, col 3 of module RingBuffer: 28
    2221:0   ||line 60, col 5 to line 60, col 14 of module RingBuffer: 28
    2221:0   ||line 61, col 7 to line 61, col 44 of module RingBuffer: 28
    2221:0   ||line 61, col 26 to line 61, col 44 of module RingBuffer: 28
    2775:0   |||line 61, col 35 to line 61, col 44 of module RingBuffer: 28:210
    2221:0   ||||line 61, col 37 to line 61, col 42 of module RingBuffer: 28
    2221:0   ||line 62, col 7 to line 62, col 30 of module RingBuffer: 28
    2221:0   line 83, col 21 to line 83, col 25 of module Disruptor_SPMC: 28
    2221:0   line 83, col 28 to line 83, col 33 of module Disruptor_SPMC: 28
    2221:0   line 83, col 36 to line 83, col 39 of module Disruptor_SPMC: 28
    2221:0   line 84, col 8 to line 84, col 48 of module Disruptor_SPMC: 28
    2772:0 <EndWrite line 86, col 1 to line 86, col 16 of module Disruptor_SPMC (91 5 94 37)>: 5:28
    2221:0   line 59, col 6 to line 59, col 17 of module Disruptor_SPMC: 116
    2221:0   |line 59, col 6 to line 59, col 10 of module Disruptor_SPMC: 88
    2221:0   |line 59, col 14 to line 59, col 17 of module Disruptor_SPMC: 88
    2221:0   line 60, col 6 to line 60, col 36 of module Disruptor_SPMC: 28
    2221:0   line 91, col 19 to line 91, col 24 of module Disruptor_SPMC: 88
    2221:0   line 91, col 27 to line 91, col 32 of module Disruptor_SPMC: 88
    2221:0   line 91, col 35 to line 91, col 41 of module Disruptor_SPMC: 28
    2221:0   line 92, col 8 to line 92, col 37 of module Disruptor_SPMC: 28
    2221:0   line 93, col 8 to line 93, col 24 of module Disruptor_SPMC: 28
    2221:0   line 94, col 8 to line 94, col 37 of module Disruptor_SPMC: 28
    2772:0 <BeginRead line 100, col 1 to line 100, col 17 of module Disruptor_SPMC (105 5 110 38)>: 32:64
    2221:0   line 105, col 8 to line 105, col 24 of module Disruptor_SPMC: 64
    2221:0   |line 105, col 8 to line 105, col 16 of module Disruptor_SPMC: 176
    2221:0   |line 105, col 21 to line 105, col 24 of module Disruptor_SPMC: 176
    2221:0   line 59, col 6 to line 59, col 17 of module Disruptor_SPMC: 192
    2221:0   |line 59, col 6 to line 59, col 10 of module Disruptor_SPMC: 128
    2221:0   |line 59, col 14 to line 59, col 17 of module Disruptor_SPMC: 128
    2221:0   line 60, col 6 to line 60, col 36 of module Disruptor_SPMC: 64
    2221:0   line 106, col 19 to line 106, col 24 of module Disruptor_SPMC: 128
    2221:0   line 106, col 27 to line 106, col 33 of module Disruptor_SPMC: 128
    2221:0   line 106, col 36 to line 106, col 41 of module Disruptor_SPMC: 64
    2221:0   line 73, col 3 to line 73, col 76 of module RingBuffer: 64
    2221:0   |line 73, col 17 to line 73, col 76 of module RingBuffer: 64
    2221:0   ||line 73, col 19 to line 73, col 28 of module RingBuffer: 64
    2221:0   ||line 73, col 37 to line 73, col 74 of module RingBuffer: 64
    2221:0   ||line 73, col 56 to line 73, col 74 of module RingBuffer: 64
    2775:0   |||line 73, col 65 to line 73, col 74 of module RingBuffer: 64:166
    2221:0   ||||line 73, col 67 to line 73, col 72 of module RingBuffer: 64
    2221:0   line 107, col 25 to line 107, col 29 of module Disruptor_SPMC: 64
    2221:0   line 107, col 32 to line 107, col 37 of module Disruptor_SPMC: 64
    2221:0   line 109, col 8 to line 109, col 80 of module Disruptor_SPMC: 64
    2221:0   |line 109, col 20 to line 109, col 80 of module Disruptor_SPMC: 64
    2221:0   ||line 109, col 22 to line 109, col 29 of module Disruptor_SPMC: 64
    2221:0   ||line 109, col 38 to line 109, col 78 of module Disruptor_SPMC: 64
    2221:0   ||line 109, col 50 to line 109, col 78 of module Disruptor_SPMC: 64
    2221:0   |||line 109, col 60 to line 109, col 77 of module Disruptor_SPMC: 64
    2221:0   ||||line 76, col 3 to line 76, col 25 of module RingBuffer: 64
    2221:0   ||||line 109, col 72 to line 109, col 76 of module Disruptor_SPMC: 64
    2221:0   |||||line 103, col 14 to line 103, col 33 of module Disruptor_SPMC: 64
    2221:0   ||||||line 62, col 1 to line 62, col 48 of module Disruptor_SPMC: 128
    2221:0   ||||||line 62, col 1 to line 62, col 48 of module Disruptor_SPMC: 128
    2221:0   ||||||line 52, col 3 to line 52, col 17 of module RingBuffer: 64
    2221:0   ||||||line 103, col 29 to line 103, col 32 of module Disruptor_SPMC: 64
    2221:0   line 110, col 8 to line 110, col 38 of module Disruptor_SPMC: 64
    2772:0 <EndRead line 112, col 1 to line 112, col 15 of module Disruptor_SPMC (117 5 120 42)>: 42:64
    2221:0   line 59, col 6 to line 59, col 17 of module Disruptor_SPMC: 240
    2221:0   |line 59, col 6 to line 59, col 10 of module Disruptor_SPMC: 176
    2221:0   |line 59, col 14 to line 59, col 17 of module Disruptor_SPMC: 176
    2221:0   line 60, col 6 to line 60, col 36 of module Disruptor_SPMC: 64
    2221:0   line 117, col 19 to line 117, col 24 of module Disruptor_SPMC: 176
    2221:0   line 117, col 27 to line 117, col 32 of module Disruptor_SPMC: 176
    2221:0   line 117, col 35 to line 117, col 41 of module Disruptor_SPMC: 64
    2221:0   line 118, col 8 to line 118, col 36 of module Disruptor_SPMC: 64
    2221:0   line 119, col 8 to line 119, col 47 of module Disruptor_SPMC: 64
    2221:0   line 120, col 8 to line 120, col 42 of module Disruptor_SPMC: 64
    2774:0 <TypeOk line 150, col 1 to line 150, col 6 of module Disruptor_SPMC>
    2221:0   line 151, col 3 to line 155, col 68 of module Disruptor_SPMC: 97
    2221:0   |line 151, col 6 to line 151, col 18 of module Disruptor_SPMC: 97
    2221:0   ||line 62, col 1 to line 62, col 48 of module Disruptor_SPMC: 97
    2221:0   ||line 62, col 1 to line 62, col 48 of module Disruptor_SPMC: 97
    2221:0   ||line 62, col 1 to line 62, col 48 of module Disruptor_SPMC: 97
    2221:0   ||line 62, col 1 to line 62, col 48 of module Disruptor_SPMC: 97
    2221:0   ||line 62, col 1 to line 62, col 48 of module Disruptor_SPMC: 97
    2221:0   ||line 62, col 46 to line 62, col 48 of module Disruptor_SPMC: 97
    2221:0   ||line 86, col 3 to line 90, col 3 of module RingBuffer: 97
    2221:0   |||line 86, col 3 to line 86, col 12 of module RingBuffer: 97
    2221:0   |||line 86, col 18 to line 90, col 3 of module RingBuffer: 97
    2221:0   ||||line 87, col 14 to line 87, col 65 of module RingBuffer: 97
    2775:0   |||||line 87, col 20 to line 87, col 65 of module RingBuffer: 97:97
    2221:0   ||||||line 87, col 22 to line 87, col 63 of module RingBuffer: 97
    2221:0   ||||line 88, col 14 to line 88, col 65 of module RingBuffer: 97
    2775:0   |||||line 88, col 20 to line 88, col 65 of module RingBuffer: 97:97
    2221:0   ||||||line 88, col 22 to line 88, col 63 of module RingBuffer: 97
    2221:0   ||||line 89, col 14 to line 89, col 65 of module RingBuffer: 97
    2775:0   |||||line 89, col 20 to line 89, col 65 of module RingBuffer: 97:97
    2221:0   ||||||line 89, col 22 to line 89, col 63 of module RingBuffer: 97
    2221:0   |line 152, col 6 to line 152, col 22 of module Disruptor_SPMC: 97
    2221:0   |line 153, col 6 to line 153, col 68 of module Disruptor_SPMC: 97
    2221:0   |line 154, col 6 to line 154, col 68 of module Disruptor_SPMC: 97
    2221:0   |line 155, col 6 to line 155, col 68 of module Disruptor_SPMC: 97
    2774:0 <NoDataRaces line 157, col 1 to line 157, col 11 of module Disruptor_SPMC>
    2221:0   line 157, col 16 to line 157, col 33 of module Disruptor_SPMC: 97
    2221:0   |line 62, col 1 to line 62, col 48 of module Disruptor_SPMC: 97
    2221:0   |line 62, col 1 to line 62, col 48 of module Disruptor_SPMC: 97
    2221:0   |line 38, col 3 to line 40, col 46 of module RingBuffer: 97
    2221:0   ||line 39, col 5 to line 40, col 46 of module RingBuffer: 194
    2221:0   |||line 39, col 8 to line 39, col 63 of module RingBuffer: 194
    2221:0   ||||line 39, col 8 to line 39, col 33 of module RingBuffer: 194
    2221:0   ||||line 39, col 38 to line 39, col 63 of module RingBuffer: 61
    2221:0   |||line 40, col 8 to line 40, col 46 of module RingBuffer: 194
    2221:0   ||line 38, col 12 to line 38, col 25 of module RingBuffer: 97
    2778:0 <StateConstraint line 23, col 1 to line 23, col 15 of module MCDisruptor_SPMC>: 176:185
    2221:0   line 23, col 20 to line 23, col 43 of module MCDisruptor_SPMC: 185
    2202:0 End of statistics.
    2199:0 185 states generated, 88 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 20.
    2268:0 The average outdegree of the complete state graph is 1 (minimum is 0, the maximum 3 and the 95th percentile is 2).
---*)
