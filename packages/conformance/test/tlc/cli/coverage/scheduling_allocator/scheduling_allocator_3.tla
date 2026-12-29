(*---
description: -coverage counts SchedulingAllocator with two clients and 2 resources. The spec uses SUBSET, UNION, DOMAIN, SubSeq and leads-to properties.
source: tlaplus/Examples specifications/allocator/SchedulingAllocator.tla
outcome: success
config: |
  CONSTANTS
    Clients = {c1, c2}
    Resources = {r1, r2}
  SPECIFICATION Allocator
  INVARIANTS TypeInvariant ResourceMutex AllocatorInvariant
  PROPERTIES ClientsWillReturn InfOftenSatisfied ClientsWillObtain
args:
  - -coverage
  - "9999"
includes:
  - SchedulingAllocator.tla
---*)
---- MODULE scheduling_allocator_3 ----
EXTENDS SchedulingAllocator
====

(*--- recorded
all:
  exit: 0
  transcript: |-
    2212:0 Implied-temporal checking--satisfiability problem has 7 branches.
    2190:0 Finished computing initial states: 1 distinct state generated at <date>.
    2192:0 Checking 7 branches of temporal properties for the complete state space with 966 total distinct states at (<date>)
    2267:0 Finished checking temporal properties in <time> at <date>
    2193:0 Model checking completed. No error has been found.
      Estimates of the probability that TLC did not check all reachable states
      because two distinct states had the same fingerprint:
      calculated (optimistic):  val = 1.8E-15
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <unsat line 25, col 3 to line 25, col 7 of module SchedulingAllocator>: 16
    2779:0 <sched line 27, col 3 to line 27, col 7 of module SchedulingAllocator>: 5
    2779:0 <alloc line 26, col 3 to line 26, col 7 of module SchedulingAllocator>: 9
    2773:0 <Init line 60, col 1 to line 60, col 4 of module SchedulingAllocator>: 1:1
    2775:0   line 61, col 14 to line 61, col 35 of module SchedulingAllocator: 1:2
    2775:0   |line 61, col 33 to line 61, col 34 of module SchedulingAllocator: 2:24
    2221:0   |line 61, col 21 to line 61, col 27 of module SchedulingAllocator: 1
    2775:0   line 62, col 14 to line 62, col 35 of module SchedulingAllocator: 1:2
    2775:0   |line 62, col 33 to line 62, col 34 of module SchedulingAllocator: 2:212
    2221:0   |line 62, col 21 to line 62, col 27 of module SchedulingAllocator: 1
    2221:0   line 63, col 6 to line 63, col 18 of module SchedulingAllocator: 1
    2772:0 <Request line 69, col 1 to line 69, col 12 of module SchedulingAllocator>: 50:114
    2221:0   line 70, col 6 to line 70, col 18 of module SchedulingAllocator: 1666
    2221:0   |line 70, col 6 to line 70, col 13 of module SchedulingAllocator: 1552
    2221:0   |line 70, col 17 to line 70, col 18 of module SchedulingAllocator: 1552
    2221:0   line 70, col 23 to line 70, col 35 of module SchedulingAllocator: 562
    2221:0   |line 70, col 23 to line 70, col 30 of module SchedulingAllocator: 448
    2221:0   |line 70, col 34 to line 70, col 35 of module SchedulingAllocator: 448
    2221:0   line 71, col 6 to line 71, col 11 of module SchedulingAllocator: 266
    2221:0   |line 71, col 6 to line 71, col 6 of module SchedulingAllocator: 152
    2221:0   |line 71, col 10 to line 71, col 11 of module SchedulingAllocator: 152
    2221:0   line 71, col 16 to line 71, col 47 of module SchedulingAllocator: 114
    2221:0   line 72, col 6 to line 72, col 30 of module SchedulingAllocator: 114
    2772:0 <Allocate line 78, col 1 to line 78, col 13 of module SchedulingAllocator>: 63:166
    2221:0   line 79, col 6 to line 79, col 11 of module SchedulingAllocator: 1718
    2221:0   |line 79, col 6 to line 79, col 6 of module SchedulingAllocator: 1552
    2221:0   |line 79, col 10 to line 79, col 11 of module SchedulingAllocator: 1552
    2221:0   line 79, col 16 to line 79, col 50 of module SchedulingAllocator: 1330
    2221:0   |line 79, col 16 to line 79, col 16 of module SchedulingAllocator: 1164
    2221:0   |line 79, col 28 to line 79, col 50 of module SchedulingAllocator: 1164
    2221:0   ||line 79, col 28 to line 79, col 36 of module SchedulingAllocator: 1164
    2221:0   |||line 51, col 14 to line 51, col 59 of module SchedulingAllocator: 1164
    2221:0   ||||line 51, col 14 to line 51, col 22 of module SchedulingAllocator: 1164
    2221:0   ||||line 51, col 27 to line 51, col 58 of module SchedulingAllocator: 1164
    2221:0   |||||line 51, col 33 to line 51, col 58 of module SchedulingAllocator: 1164
    2221:0   ||||||line 51, col 34 to line 51, col 41 of module SchedulingAllocator: 2328
    2221:0   ||||||line 51, col 51 to line 51, col 57 of module SchedulingAllocator: 1164
    2221:0   ||line 79, col 43 to line 79, col 50 of module SchedulingAllocator: 1164
    2221:0   line 81, col 12 to line 81, col 23 of module SchedulingAllocator: 540
    2221:0   |line 81, col 12 to line 81, col 19 of module SchedulingAllocator: 374
    2221:0   |line 81, col 23 to line 81, col 23 of module SchedulingAllocator: 374
    2221:0   line 82, col 12 to line 82, col 56 of module SchedulingAllocator: 158
    2221:0   |line 82, col 30 to line 82, col 56 of module SchedulingAllocator: 50
    2221:0   ||line 82, col 30 to line 82, col 51 of module SchedulingAllocator: 42
    2221:0   ||line 82, col 55 to line 82, col 56 of module SchedulingAllocator: 42
    2221:0   |line 82, col 21 to line 82, col 26 of module SchedulingAllocator: 200
    2221:0   line 83, col 12 to line 83, col 65 of module SchedulingAllocator: 166
    2221:0   |line 83, col 21 to line 83, col 65 of module SchedulingAllocator: 166
    2221:0   ||line 83, col 24 to line 83, col 35 of module SchedulingAllocator: 166
    2221:0   ||line 83, col 42 to line 83, col 54 of module SchedulingAllocator: 110
    2221:0   ||line 83, col 61 to line 83, col 65 of module SchedulingAllocator: 56
    2221:0   line 80, col 15 to line 80, col 26 of module SchedulingAllocator: 350
    2221:0   line 84, col 6 to line 84, col 44 of module SchedulingAllocator: 166
    2221:0   line 85, col 6 to line 85, col 41 of module SchedulingAllocator: 166
    2772:0 <Return line 89, col 1 to line 89, col 11 of module SchedulingAllocator>: 0:154
    2221:0   line 90, col 6 to line 90, col 11 of module SchedulingAllocator: 1706
    2221:0   |line 90, col 6 to line 90, col 6 of module SchedulingAllocator: 1552
    2221:0   |line 90, col 10 to line 90, col 11 of module SchedulingAllocator: 1552
    2221:0   line 90, col 16 to line 90, col 35 of module SchedulingAllocator: 1318
    2221:0   |line 90, col 16 to line 90, col 16 of module SchedulingAllocator: 1164
    2221:0   |line 90, col 28 to line 90, col 35 of module SchedulingAllocator: 1164
    2221:0   line 91, col 6 to line 91, col 41 of module SchedulingAllocator: 154
    2221:0   line 92, col 6 to line 92, col 30 of module SchedulingAllocator: 154
    2772:0 <Schedule line 96, col 1 to line 96, col 8 of module SchedulingAllocator>: 24:104
    2221:0   line 97, col 6 to line 97, col 20 of module SchedulingAllocator: 289
    2221:0   |line 97, col 6 to line 97, col 15 of module SchedulingAllocator: 194
    2221:0   ||line 57, col 15 to line 57, col 72 of module SchedulingAllocator: 194
    2221:0   |||line 57, col 33 to line 57, col 70 of module SchedulingAllocator: 388
    2221:0   ||||line 57, col 33 to line 57, col 45 of module SchedulingAllocator: 388
    2221:0   ||||line 57, col 50 to line 57, col 70 of module SchedulingAllocator: 276
    2221:0   |||||line 57, col 50 to line 57, col 50 of module SchedulingAllocator: 276
    2221:0   |||||line 57, col 59 to line 57, col 70 of module SchedulingAllocator: 276
    2221:0   ||||||line 54, col 13 to line 54, col 37 of module SchedulingAllocator: 276
    2221:0   |||||||line 54, col 15 to line 54, col 18 of module SchedulingAllocator: 294
    2221:0   |||||||line 54, col 28 to line 54, col 35 of module SchedulingAllocator: 276
    2221:0   ||||||line 57, col 65 to line 57, col 69 of module SchedulingAllocator: 276
    2221:0   |||line 57, col 23 to line 57, col 29 of module SchedulingAllocator: 194
    2221:0   |line 97, col 19 to line 97, col 20 of module SchedulingAllocator: 194
    2221:0   line 98, col 39 to line 98, col 61 of module SchedulingAllocator: 104
    2221:0   line 98, col 16 to line 98, col 35 of module SchedulingAllocator: 95
    2221:0   |line 39, col 7 to line 43, col 42 of module SchedulingAllocator: 95
    2221:0   ||line 40, col 8 to line 43, col 42 of module SchedulingAllocator: 217
    2221:0   |||line 40, col 11 to line 40, col 17 of module SchedulingAllocator: 217
    2775:0   |||line 40, col 24 to line 40, col 32 of module SchedulingAllocator: 104:208
    2221:0   ||||line 40, col 26 to line 40, col 30 of module SchedulingAllocator: 104
    2221:0   |||line 41, col 23 to line 42, col 67 of module SchedulingAllocator: 113
    2221:0   ||||line 42, col 25 to line 42, col 65 of module SchedulingAllocator: 122
    2221:0   ||||line 41, col 31 to line 41, col 32 of module SchedulingAllocator: 113
    2221:0   |||line 43, col 17 to line 43, col 42 of module SchedulingAllocator: 113
    2775:0   ||||line 43, col 23 to line 43, col 42 of module SchedulingAllocator: 113:235
    2221:0   |||||line 43, col 25 to line 43, col 29 of module SchedulingAllocator: 122
    2221:0   |||||line 43, col 39 to line 43, col 40 of module SchedulingAllocator: 113
    2221:0   ||line 39, col 20 to line 39, col 27 of module SchedulingAllocator: 95
    2221:0   |line 44, col 7 to line 44, col 14 of module SchedulingAllocator: 95
    2221:0   |line 98, col 25 to line 98, col 34 of module SchedulingAllocator: 95
    2775:0   ||line 57, col 15 to line 57, col 72 of module SchedulingAllocator: 95:574
    2221:0   |||line 57, col 33 to line 57, col 70 of module SchedulingAllocator: 190
    2221:0   ||||line 57, col 33 to line 57, col 45 of module SchedulingAllocator: 190
    2221:0   ||||line 57, col 50 to line 57, col 70 of module SchedulingAllocator: 158
    2221:0   |||||line 57, col 50 to line 57, col 50 of module SchedulingAllocator: 158
    2221:0   |||||line 57, col 59 to line 57, col 70 of module SchedulingAllocator: 158
    2221:0   ||||||line 54, col 13 to line 54, col 37 of module SchedulingAllocator: 158
    2221:0   |||||||line 54, col 15 to line 54, col 18 of module SchedulingAllocator: 108
    2221:0   |||||||line 54, col 28 to line 54, col 35 of module SchedulingAllocator: 158
    2221:0   ||||||line 57, col 65 to line 57, col 69 of module SchedulingAllocator: 158
    2221:0   |||line 57, col 23 to line 57, col 29 of module SchedulingAllocator: 95
    2221:0   line 99, col 6 to line 99, col 30 of module SchedulingAllocator: 104
    2774:0 <TypeInvariant line 30, col 1 to line 30, col 13 of module SchedulingAllocator>
    2221:0   line 31, col 3 to line 33, col 27 of module SchedulingAllocator: 138
    2774:0 <ResourceMutex line 128, col 1 to line 128, col 13 of module SchedulingAllocator>
    2221:0   line 129, col 3 to line 129, col 65 of module SchedulingAllocator: 138
    2221:0   |line 129, col 26 to line 129, col 65 of module SchedulingAllocator: 552
    2221:0   ||line 129, col 26 to line 129, col 32 of module SchedulingAllocator: 552
    2221:0   ||line 129, col 37 to line 129, col 65 of module SchedulingAllocator: 276
    2221:0   |line 129, col 16 to line 129, col 22 of module SchedulingAllocator: 138
    2774:0 <AllocatorInvariant line 140, col 1 to line 140, col 18 of module SchedulingAllocator>
    2221:0   line 141, col 3 to line 151, col 71 of module SchedulingAllocator: 138
    2221:0   |line 142, col 6 to line 142, col 49 of module SchedulingAllocator: 138
    2221:0   ||line 142, col 30 to line 142, col 49 of module SchedulingAllocator: 130
    2221:0   ||line 142, col 15 to line 142, col 26 of module SchedulingAllocator: 138
    2221:0   |line 144, col 6 to line 144, col 40 of module SchedulingAllocator: 138
    2221:0   ||line 144, col 28 to line 144, col 40 of module SchedulingAllocator: 72
    2221:0   ||line 144, col 15 to line 144, col 24 of module SchedulingAllocator: 138
    2775:0   |||line 57, col 15 to line 57, col 72 of module SchedulingAllocator: 138:210
    2221:0   ||||line 57, col 33 to line 57, col 70 of module SchedulingAllocator: 276
    2221:0   |||||line 57, col 33 to line 57, col 45 of module SchedulingAllocator: 276
    2221:0   |||||line 57, col 50 to line 57, col 70 of module SchedulingAllocator: 202
    2221:0   ||||||line 57, col 50 to line 57, col 50 of module SchedulingAllocator: 202
    2221:0   ||||||line 57, col 59 to line 57, col 70 of module SchedulingAllocator: 202
    2221:0   |||||||line 54, col 13 to line 54, col 37 of module SchedulingAllocator: 202
    2221:0   ||||||||line 54, col 15 to line 54, col 18 of module SchedulingAllocator: 228
    2221:0   ||||||||line 54, col 28 to line 54, col 35 of module SchedulingAllocator: 202
    2221:0   |||||||line 57, col 65 to line 57, col 69 of module SchedulingAllocator: 202
    2221:0   ||||line 57, col 23 to line 57, col 29 of module SchedulingAllocator: 138
    2221:0   |line 147, col 6 to line 148, col 49 of module SchedulingAllocator: 138
    2221:0   ||line 147, col 30 to line 148, col 49 of module SchedulingAllocator: 130
    2221:0   |||line 148, col 9 to line 148, col 49 of module SchedulingAllocator: 34
    2221:0   |||line 147, col 39 to line 147, col 44 of module SchedulingAllocator: 130
    2221:0   ||line 147, col 15 to line 147, col 26 of module SchedulingAllocator: 138
    2221:0   |line 151, col 6 to line 151, col 71 of module SchedulingAllocator: 138
    2221:0   ||line 151, col 30 to line 151, col 71 of module SchedulingAllocator: 130
    2221:0   |||line 151, col 30 to line 151, col 44 of module SchedulingAllocator: 130
    2221:0   |||line 151, col 56 to line 151, col 71 of module SchedulingAllocator: 130
    2221:0   ||||line 136, col 3 to line 138, col 52 of module SchedulingAllocator: 130
    2221:0   |||||line 136, col 3 to line 137, col 68 of module SchedulingAllocator: 130
    2221:0   ||||||line 136, col 3 to line 136, col 11 of module SchedulingAllocator: 130
    2221:0   |||||||line 51, col 14 to line 51, col 59 of module SchedulingAllocator: 130
    2221:0   ||||||||line 51, col 14 to line 51, col 22 of module SchedulingAllocator: 130
    2221:0   ||||||||line 51, col 27 to line 51, col 58 of module SchedulingAllocator: 130
    2221:0   |||||||||line 51, col 33 to line 51, col 58 of module SchedulingAllocator: 130
    2221:0   ||||||||||line 51, col 34 to line 51, col 41 of module SchedulingAllocator: 260
    2221:0   ||||||||||line 51, col 51 to line 51, col 57 of module SchedulingAllocator: 130
    2221:0   ||||||line 137, col 9 to line 137, col 67 of module SchedulingAllocator: 130
    2775:0   |||||||line 137, col 15 to line 137, col 67 of module SchedulingAllocator: 130:172
    2221:0   ||||||||line 137, col 16 to line 137, col 51 of module SchedulingAllocator: 34
    2221:0   ||||||||line 137, col 61 to line 137, col 66 of module SchedulingAllocator: 130
    2221:0   |||||line 138, col 9 to line 138, col 51 of module SchedulingAllocator: 130
    2775:0   ||||||line 138, col 15 to line 138, col 51 of module SchedulingAllocator: 130:132
    2221:0   |||||||line 138, col 16 to line 138, col 23 of module SchedulingAllocator: 62
    2221:0   |||||||line 138, col 33 to line 138, col 50 of module SchedulingAllocator: 130
    2221:0   ||||||||line 132, col 3 to line 132, col 24 of module SchedulingAllocator: 130
    2221:0   |||||||||line 132, col 3 to line 132, col 9 of module SchedulingAllocator: 130
    2221:0   |||||||||line 132, col 13 to line 132, col 24 of module SchedulingAllocator: 130
    2221:0   ||||||||||line 54, col 13 to line 54, col 37 of module SchedulingAllocator: 130
    2221:0   |||||||||||line 54, col 15 to line 54, col 18 of module SchedulingAllocator: 198
    2221:0   |||||||||||line 54, col 28 to line 54, col 35 of module SchedulingAllocator: 130
    2221:0   ||||||||||line 132, col 19 to line 132, col 23 of module SchedulingAllocator: 130
    2221:0   ||||line 151, col 70 to line 151, col 70 of module SchedulingAllocator: 130
    2221:0   ||line 151, col 15 to line 151, col 26 of module SchedulingAllocator: 138
    2202:0 End of statistics.
    2199:0 377 states generated, 138 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 6.
    2268:0 The average outdegree of the complete state graph is 1 (minimum is 0, the maximum 6 and the 95th percentile is 4).
---*)
