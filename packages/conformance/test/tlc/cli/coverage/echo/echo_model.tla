(*---
description: -coverage counts Echo, which computes a transitive closure with a recursive function.
source: tlatools/org.lamport.tlatools/test-model/Echo/MCEcho.tla
outcome: success
config: |
  CONSTANTS
      Node <- N1
      initiator <- I1
      R <- R1
  CONSTANT
      NoNode = NoNode
  SPECIFICATION
      Spec
  INVARIANT
      TypeOK
      AncestorProperties
  VIEW
  	View
  POSTCONDITION
      PostCondition
args:
  - -coverage
  - "9999"
includes:
  - MCEcho.tla
  - Echo.tla
  - Relation.tla
---*)
---- MODULE echo_model ----
EXTENDS MCEcho
====

(*--- recorded
all:
  exit: 0
  transcript: |-
    2190:0 Finished computing initial states: 1 distinct state generated at <date>.
    2193:0 Model checking completed. No error has been found.
      Estimates of the probability that TLC did not check all reachable states
      because two distinct states had the same fingerprint:
      calculated (optimistic):  val = 1.7E-16
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <pc line 77, col 18 to line 77, col 19 of module Echo>: 16
    2779:0 <parent line 88, col 11 to line 88, col 16 of module Echo>: 6
    2779:0 <rcvd line 88, col 29 to line 88, col 32 of module Echo>: 12
    2779:0 <nbrs line 88, col 35 to line 88, col 38 of module Echo>: 1
    2779:0 <children line 88, col 19 to line 88, col 26 of module Echo>: 8
    2779:0 <inbox line 77, col 11 to line 77, col 15 of module Echo>: 23
    2773:0 <Init line 94, col 1 to line 94, col 4 of module Echo>: 1:1
    2775:0   line 95, col 20 to line 95, col 38 of module Echo: 1:3
    2775:0   |line 95, col 36 to line 95, col 37 of module Echo: 3:79
    2221:0   |line 95, col 27 to line 95, col 30 of module Echo: 1
    2775:0   ||line 5, col 7 to line 5, col 21 of module MCEcho: 1:4
    2775:0   line 97, col 21 to line 97, col 46 of module Echo: 1:3
    2221:0   |line 97, col 40 to line 97, col 45 of module Echo: 3
    2221:0   |line 97, col 31 to line 97, col 34 of module Echo: 1
    2775:0   ||line 5, col 7 to line 5, col 21 of module MCEcho: 1:4
    2775:0   line 98, col 23 to line 98, col 44 of module Echo: 1:3
    2775:0   |line 98, col 42 to line 98, col 43 of module Echo: 3:186
    2221:0   |line 98, col 33 to line 98, col 36 of module Echo: 1
    2775:0   ||line 5, col 7 to line 5, col 21 of module MCEcho: 1:4
    2775:0   line 99, col 19 to line 99, col 39 of module Echo: 1:3
    2221:0   |line 99, col 29 to line 99, col 32 of module Echo: 1
    2775:0   ||line 5, col 7 to line 5, col 21 of module MCEcho: 1:4
    2775:0   line 100, col 19 to line 100, col 53 of module Echo: 1:3
    2221:0   |line 100, col 38 to line 100, col 52 of module Echo: 3
    2775:0   ||line 24, col 17 to line 24, col 39 of module Echo: 3:675
    2221:0   |||line 24, col 32 to line 24, col 37 of module Echo: 9
    2221:0   ||||line 24, col 32 to line 24, col 32 of module Echo: 9
    2221:0   |||||line 22, col 7 to line 24, col 43 of module MCEcho: 9
    2221:0   ||||||line 22, col 33 to line 24, col 41 of module MCEcho: 9
    2221:0   |||||||line 22, col 36 to line 22, col 52 of module MCEcho: 9
    2221:0   |||||||line 23, col 38 to line 23, col 42 of module MCEcho: 3
    2221:0   |||||||line 24, col 38 to line 24, col 41 of module MCEcho: 6
    2221:0   ||||||line 22, col 19 to line 22, col 26 of module MCEcho: 9
    2221:0   ||||line 24, col 32 to line 24, col 37 of module Echo: 9
    2221:0   |||line 24, col 25 to line 24, col 28 of module Echo: 3
    2775:0   ||||line 5, col 7 to line 5, col 21 of module MCEcho: 3:12
    2221:0   ||line 100, col 48 to line 100, col 51 of module Echo: 3
    2221:0   |line 100, col 29 to line 100, col 32 of module Echo: 1
    2775:0   ||line 5, col 7 to line 5, col 21 of module MCEcho: 1:4
    2221:0   line 101, col 12 to line 101, col 43 of module Echo: 1
    2775:0   |line 101, col 17 to line 101, col 43 of module Echo: 1:3
    2221:0   ||line 101, col 27 to line 101, col 33 of module Echo: 1
    2772:0 <n0 line 103, col 1 to line 103, col 8 of module Echo>: 8:14
    2221:0   line 103, col 16 to line 103, col 30 of module Echo: 239
    2221:0   |line 103, col 16 to line 103, col 23 of module Echo: 225
    2221:0   line 104, col 19 to line 104, col 34 of module Echo: 14
    2221:0   line 105, col 27 to line 105, col 74 of module Echo: 4
    2221:0   |line 105, col 36 to line 105, col 74 of module Echo: 4
    2775:0   ||line 85, col 3 to line 86, col 30 of module Echo: 4:12
    2221:0   |||line 85, col 19 to line 86, col 29 of module Echo: 12
    2221:0   ||||line 85, col 22 to line 85, col 31 of module Echo: 12
    2221:0   ||||line 85, col 38 to line 85, col 77 of module Echo: 8
    2221:0   |||||line 85, col 38 to line 85, col 43 of module Echo: 8
    2775:0   |||||line 85, col 50 to line 85, col 77 of module Echo: 8:88
    2221:0   ||||||line 85, col 51 to line 85, col 76 of module Echo: 8
    2221:0   ||||line 86, col 24 to line 86, col 29 of module Echo: 4
    2221:0   |||line 85, col 10 to line 85, col 13 of module Echo: 4
    2775:0   ||||line 5, col 7 to line 5, col 21 of module MCEcho: 4:16
    2221:0   ||line 105, col 46 to line 105, col 50 of module Echo: 4
    2221:0   ||line 105, col 53 to line 105, col 56 of module Echo: 4
    2221:0   ||line 105, col 59 to line 105, col 68 of module Echo: 4
    2221:0   line 106, col 24 to line 107, col 40 of module Echo: 10
    2221:0   line 108, col 16 to line 108, col 47 of module Echo: 14
    2221:0   line 109, col 16 to line 109, col 59 of module Echo: 14
    2772:0 <n1 line 111, col 1 to line 111, col 8 of module Echo>: 49:77
    2221:0   line 111, col 16 to line 111, col 30 of module Echo: 297
    2221:0   |line 111, col 16 to line 111, col 23 of module Echo: 225
    2221:0   line 112, col 19 to line 112, col 54 of module Echo: 127
    2221:0   line 115, col 34 to line 115, col 77 of module Echo: 56
    2221:0   line 116, col 37 to line 116, col 71 of module Echo: 56
    2221:0   |line 116, col 37 to line 116, col 52 of module Echo: 56
    2221:0   |line 116, col 57 to line 116, col 71 of module Echo: 26
    2221:0   line 117, col 45 to line 118, col 97 of module Echo: 8
    2221:0   line 119, col 45 to line 119, col 88 of module Echo: 8
    2221:0   line 120, col 45 to line 120, col 103 of module Echo: 8
    2221:0   |line 120, col 54 to line 120, col 103 of module Echo: 8
    2775:0   ||line 85, col 3 to line 86, col 30 of module Echo: 8:24
    2221:0   |||line 85, col 19 to line 86, col 29 of module Echo: 24
    2221:0   ||||line 85, col 22 to line 85, col 31 of module Echo: 24
    2221:0   ||||line 85, col 38 to line 85, col 77 of module Echo: 8
    2221:0   |||||line 85, col 38 to line 85, col 43 of module Echo: 8
    2775:0   |||||line 85, col 50 to line 85, col 77 of module Echo: 8:190
    2221:0   ||||||line 85, col 51 to line 85, col 76 of module Echo: 8
    2221:0   ||||line 86, col 24 to line 86, col 29 of module Echo: 16
    2221:0   |||line 85, col 10 to line 85, col 13 of module Echo: 8
    2775:0   ||||line 5, col 7 to line 5, col 21 of module MCEcho: 8:32
    2221:0   ||line 120, col 64 to line 120, col 66 of module Echo: 8
    2221:0   ||line 120, col 69 to line 120, col 72 of module Echo: 8
    2221:0   ||line 120, col 75 to line 120, col 97 of module Echo: 8
    2221:0   line 121, col 45 to line 121, col 56 of module Echo: 48
    2221:0   line 122, col 45 to line 122, col 60 of module Echo: 48
    2221:0   line 123, col 37 to line 123, col 50 of module Echo: 56
    2221:0   line 124, col 45 to line 124, col 114 of module Echo: 18
    2221:0   |line 124, col 57 to line 124, col 114 of module Echo: 18
    2221:0   ||line 124, col 58 to line 124, col 65 of module Echo: 18
    2221:0   ||line 124, col 74 to line 124, col 113 of module Echo: 18
    2221:0   ||line 124, col 84 to line 124, col 113 of module Echo: 18
    2221:0   |||line 124, col 84 to line 124, col 97 of module Echo: 18
    2775:0   |||line 124, col 104 to line 124, col 113 of module Echo: 18:76
    2221:0   ||||line 124, col 105 to line 124, col 112 of module Echo: 18
    2221:0   line 125, col 45 to line 125, col 48 of module Echo: 38
    2221:0   line 126, col 45 to line 126, col 62 of module Echo: 38
    2221:0   line 113, col 38 to line 113, col 48 of module Echo: 106
    2221:0   line 127, col 27 to line 127, col 58 of module Echo: 56
    2221:0   line 128, col 27 to line 128, col 58 of module Echo: 21
    2221:0   line 129, col 27 to line 129, col 71 of module Echo: 21
    2221:0   line 130, col 16 to line 130, col 27 of module Echo: 77
    2772:0 <n2 line 132, col 1 to line 132, col 8 of module Echo>: 17:21
    2221:0   line 132, col 16 to line 132, col 30 of module Echo: 246
    2221:0   |line 132, col 16 to line 132, col 23 of module Echo: 225
    2221:0   line 133, col 19 to line 133, col 34 of module Echo: 21
    2221:0   line 134, col 27 to line 135, col 79 of module Echo: 18
    2221:0   line 136, col 27 to line 136, col 71 of module Echo: 18
    2221:0   |line 136, col 36 to line 136, col 71 of module Echo: 18
    2221:0   ||line 80, col 25 to line 80, col 79 of module Echo: 18
    2221:0   |||line 80, col 26 to line 80, col 28 of module Echo: 18
    2221:0   |||line 80, col 37 to line 80, col 78 of module Echo: 18
    2221:0   |||line 80, col 44 to line 80, col 78 of module Echo: 18
    2775:0   ||||line 80, col 51 to line 80, col 78 of module Echo: 18:162
    2221:0   |||||line 80, col 52 to line 80, col 77 of module Echo: 18
    2221:0   ||line 136, col 41 to line 136, col 45 of module Echo: 18
    2221:0   ||line 136, col 48 to line 136, col 51 of module Echo: 18
    2221:0   ||line 136, col 54 to line 136, col 65 of module Echo: 18
    2221:0   line 137, col 24 to line 138, col 40 of module Echo: 3
    2221:0   line 139, col 16 to line 139, col 49 of module Echo: 21
    2221:0   line 140, col 16 to line 140, col 59 of module Echo: 21
    2772:0 <Terminating line 145, col 1 to line 145, col 11 of module Echo>: 0:3
    2221:0   line 145, col 40 to line 145, col 56 of module Echo: 90
    2221:0   |line 145, col 40 to line 145, col 47 of module Echo: 81
    2221:0   line 145, col 31 to line 145, col 37 of module Echo: 75
    2221:0   line 146, col 19 to line 146, col 32 of module Echo: 3
    2774:0 <TypeOK line 160, col 1 to line 160, col 6 of module Echo>
    2221:0   line 161, col 3 to line 167, col 63 of module Echo: 75
    2221:0   |line 161, col 6 to line 161, col 46 of module Echo: 75
    2221:0   ||line 161, col 6 to line 161, col 11 of module Echo: 75
    2221:0   ||line 161, col 17 to line 161, col 46 of module Echo: 75
    2221:0   |||line 161, col 18 to line 161, col 21 of module Echo: 75
    2221:0   |||line 161, col 27 to line 161, col 44 of module Echo: 75
    2221:0   ||||line 161, col 27 to line 161, col 30 of module Echo: 75
    2775:0   ||||line 161, col 37 to line 161, col 44 of module Echo: 75:150
    2221:0   |||||line 161, col 38 to line 161, col 43 of module Echo: 75
    2221:0   |line 162, col 6 to line 162, col 39 of module Echo: 75
    2221:0   |line 163, col 6 to line 163, col 27 of module Echo: 75
    2221:0   |line 164, col 6 to line 164, col 35 of module Echo: 75
    2221:0   |line 165, col 6 to line 165, col 78 of module Echo: 75
    2221:0   ||line 165, col 22 to line 165, col 78 of module Echo: 225
    2221:0   |||line 165, col 22 to line 165, col 43 of module Echo: 225
    2221:0   ||||line 165, col 22 to line 165, col 28 of module Echo: 225
    2221:0   ||||line 165, col 32 to line 165, col 43 of module Echo: 225
    2221:0   |||||line 24, col 17 to line 24, col 39 of module Echo: 225
    2221:0   ||||||line 24, col 32 to line 24, col 37 of module Echo: 675
    2221:0   |||||||line 24, col 32 to line 24, col 32 of module Echo: 675
    2221:0   ||||||||line 22, col 7 to line 24, col 43 of module MCEcho: 675
    2221:0   |||||||||line 22, col 33 to line 24, col 41 of module MCEcho: 675
    2221:0   ||||||||||line 22, col 36 to line 22, col 52 of module MCEcho: 675
    2221:0   ||||||||||line 23, col 38 to line 23, col 42 of module MCEcho: 225
    2221:0   ||||||||||line 24, col 38 to line 24, col 41 of module MCEcho: 450
    2221:0   |||||||||line 22, col 19 to line 22, col 26 of module MCEcho: 675
    2221:0   |||||||line 24, col 32 to line 24, col 37 of module Echo: 675
    2221:0   ||||||line 24, col 25 to line 24, col 28 of module Echo: 225
    2775:0   |||||||line 5, col 7 to line 5, col 21 of module MCEcho: 225:900
    2221:0   |||||line 165, col 42 to line 165, col 42 of module Echo: 225
    2221:0   |||line 165, col 48 to line 165, col 78 of module Echo: 225
    2221:0   ||line 165, col 15 to line 165, col 18 of module Echo: 75
    2775:0   |||line 5, col 7 to line 5, col 21 of module MCEcho: 75:300
    2221:0   |line 166, col 6 to line 166, col 63 of module Echo: 75
    2221:0   |line 167, col 6 to line 167, col 63 of module Echo: 75
    2221:0   ||line 167, col 22 to line 167, col 63 of module Echo: 225
    2221:0   |||line 167, col 44 to line 167, col 63 of module Echo: 64
    2221:0   |||line 167, col 33 to line 167, col 40 of module Echo: 225
    2221:0   ||line 167, col 15 to line 167, col 18 of module Echo: 75
    2775:0   |||line 5, col 7 to line 5, col 21 of module MCEcho: 75:300
    2774:0 <AncestorProperties line 190, col 1 to line 190, col 18 of module Echo>
    2221:0   line 191, col 3 to line 194, col 36 of module Echo: 75
    2221:0   |line 191, col 4 to line 191, col 33 of module Echo: 75
    2221:0   ||line 191, col 20 to line 191, col 33 of module Echo: 81
    2221:0   ||line 191, col 13 to line 191, col 16 of module Echo: 75
    2775:0   |||line 5, col 7 to line 5, col 21 of module MCEcho: 75:156
    2221:0   |line 192, col 17 to line 192, col 26 of module Echo: 3
    2221:0   ||line 184, col 15 to line 184, col 47 of module Echo: 3
    2221:0   |||line 39, col 7 to line 42, col 79 of module Relation: 3
    2221:0   ||||line 40, col 11 to line 42, col 79 of module Relation: 927
    2221:0   |||||line 40, col 26 to line 42, col 78 of module Relation: 939
    2221:0   ||||||line 40, col 29 to line 40, col 31 of module Relation: 939
    2221:0   ||||||line 40, col 38 to line 40, col 43 of module Relation: 694
    2221:0   ||||||line 41, col 31 to line 42, col 78 of module Relation: 245
    2221:0   |||||||line 41, col 34 to line 41, col 47 of module Relation: 245
    2221:0   |||||||line 42, col 34 to line 42, col 78 of module Relation: 197
    2221:0   ||||||||line 42, col 47 to line 42, col 78 of module Relation: 587
    2221:0   |||||||||line 42, col 47 to line 42, col 60 of module Relation: 587
    2221:0   |||||||||line 42, col 65 to line 42, col 78 of module Relation: 92
    2221:0   ||||||||line 42, col 43 to line 42, col 43 of module Relation: 197
    2221:0   |||||line 40, col 20 to line 40, col 20 of module Relation: 927
    2221:0   ||||line 39, col 18 to line 39, col 20 of module Relation: 3
    2221:0   |||line 38, col 12 to line 38, col 25 of module Relation: 3
    2221:0   |||line 43, col 7 to line 43, col 13 of module Relation: 3
    2221:0   |||line 184, col 33 to line 184, col 40 of module Echo: 3
    2221:0   ||||line 183, col 13 to line 183, col 44 of module Echo: 3
    2221:0   |||||line 183, col 31 to line 183, col 43 of module Echo: 694
    2221:0   |||||line 183, col 22 to line 183, col 25 of module Echo: 3
    2221:0   |||line 184, col 43 to line 184, col 46 of module Echo: 3
    2775:0   ||||line 5, col 7 to line 5, col 21 of module MCEcho: 3:784
    2221:0   |line 193, col 10 to line 194, col 36 of module Echo: 3
    2221:0   ||line 193, col 13 to line 193, col 59 of module Echo: 3
    2221:0   |||line 193, col 43 to line 193, col 59 of module Echo: 6
    2221:0   |||line 193, col 22 to line 193, col 39 of module Echo: 3
    2221:0   ||||line 193, col 22 to line 193, col 25 of module Echo: 3
    2775:0   |||||line 5, col 7 to line 5, col 21 of module MCEcho: 3:9
    2221:0   ||||line 193, col 29 to line 193, col 39 of module Echo: 3
    2221:0   ||line 194, col 13 to line 194, col 36 of module Echo: 3
    2221:0   |||line 17, col 24 to line 17, col 44 of module Relation: 3
    2221:0   ||||line 17, col 37 to line 17, col 44 of module Relation: 9
    2221:0   ||||line 17, col 33 to line 17, col 33 of module Relation: 3
    2221:0   |||line 194, col 27 to line 194, col 29 of module Echo: 3
    2221:0   |||line 194, col 32 to line 194, col 35 of module Echo: 3
    2775:0   ||||line 5, col 7 to line 5, col 21 of module MCEcho: 3:12
    2202:0 End of statistics.
    2199:0 116 states generated, 75 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 16.
    2268:0 The average outdegree of the complete state graph is 1 (minimum is 0, the maximum 3 and the 95th percentile is 2).
---*)
