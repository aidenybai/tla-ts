(*---
description: -coverage counts ReadersWriters with an actor count of 2. The spec uses sequence operators, CASE, DOMAIN and fair actions.
source: tlaplus/Examples specifications/ReadersWriters/ReadersWriters.tla
outcome: success
config: |
  CONSTANT NumActors = 2
  SPECIFICATION Spec
  INVARIANTS TypeOK Safety
  PROPERTY Liveness
args:
  - -coverage
  - "9999"
includes:
  - ReadersWriters.tla
---*)
---- MODULE readers_writers_2 ----
EXTENDS ReadersWriters
====

(*--- recorded
all:
  exit: 0
  transcript: |-
    2212:0 Implied-temporal checking--satisfiability problem has 1 branches.
    2190:0 Finished computing initial states: 1 distinct state generated at <date>.
    2192:0 Checking temporal properties for the complete state space with 390 total distinct states at (<date>)
    2267:0 Finished checking temporal properties in <time> at <date>
    2193:0 Model checking completed. No error has been found.
      Estimates of the probability that TLC did not check all reachable states
      because two distinct states had the same fingerprint:
      calculated (optimistic):  val = 1.2E-14
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <writers line 13, col 5 to line 13, col 11 of module ReadersWriters>: 3
    2779:0 <readers line 12, col 5 to line 12, col 11 of module ReadersWriters>: 4
    2779:0 <waiting line 14, col 5 to line 14, col 11 of module ReadersWriters>: 66
    2773:0 <Init line 79, col 1 to line 79, col 4 of module ReadersWriters>: 1:1
    2775:0   line 80, col 8 to line 80, col 19 of module ReadersWriters: 1:195
    2775:0   line 81, col 8 to line 81, col 19 of module ReadersWriters: 1:2004
    2221:0   line 82, col 8 to line 82, col 21 of module ReadersWriters: 1
    2772:0 <TryRead line 35, col 1 to line 35, col 14 of module ReadersWriters>: 157:192
    2221:0   line 36, col 8 to line 36, col 33 of module ReadersWriters: 972
    2221:0   |line 36, col 8 to line 36, col 12 of module ReadersWriters: 780
    2221:0   |line 36, col 21 to line 36, col 33 of module ReadersWriters: 780
    2221:0   ||line 25, col 19 to line 25, col 66 of module ReadersWriters: 780
    2221:0   |||line 25, col 21 to line 25, col 24 of module ReadersWriters: 1176
    2221:0   |||line 25, col 34 to line 25, col 64 of module ReadersWriters: 780
    2775:0   ||||line 20, col 13 to line 20, col 37 of module ReadersWriters: 780:1956
    2221:0   |||||line 20, col 15 to line 20, col 18 of module ReadersWriters: 1176
    2221:0   |||||line 20, col 28 to line 20, col 35 of module ReadersWriters: 780
    2221:0   ||||line 25, col 40 to line 25, col 63 of module ReadersWriters: 780
    2221:0   line 37, col 8 to line 37, col 52 of module ReadersWriters: 192
    2221:0   line 38, col 8 to line 38, col 37 of module ReadersWriters: 192
    2772:0 <TryWrite line 40, col 1 to line 40, col 15 of module ReadersWriters>: 152:192
    2221:0   line 41, col 8 to line 41, col 34 of module ReadersWriters: 972
    2221:0   |line 41, col 8 to line 41, col 12 of module ReadersWriters: 780
    2221:0   |line 41, col 21 to line 41, col 34 of module ReadersWriters: 780
    2221:0   ||line 27, col 19 to line 27, col 67 of module ReadersWriters: 780
    2221:0   |||line 27, col 21 to line 27, col 24 of module ReadersWriters: 1176
    2221:0   |||line 27, col 34 to line 27, col 65 of module ReadersWriters: 780
    2775:0   ||||line 20, col 13 to line 20, col 37 of module ReadersWriters: 780:1956
    2221:0   |||||line 20, col 15 to line 20, col 18 of module ReadersWriters: 1176
    2221:0   |||||line 20, col 28 to line 20, col 35 of module ReadersWriters: 780
    2221:0   ||||line 27, col 40 to line 27, col 64 of module ReadersWriters: 780
    2221:0   line 42, col 8 to line 42, col 53 of module ReadersWriters: 192
    2221:0   line 43, col 8 to line 43, col 37 of module ReadersWriters: 192
    2772:0 <ReadOrWrite line 56, col 1 to line 56, col 11 of module ReadersWriters>: 80:160
    2221:0   line 57, col 8 to line 57, col 22 of module ReadersWriters: 550
    2221:0   |line 57, col 8 to line 57, col 14 of module ReadersWriters: 390
    2221:0   |line 57, col 19 to line 57, col 22 of module ReadersWriters: 390
    2221:0   line 58, col 8 to line 58, col 19 of module ReadersWriters: 544
    2221:0   |line 58, col 8 to line 58, col 14 of module ReadersWriters: 384
    2221:0   |line 58, col 18 to line 58, col 19 of module ReadersWriters: 384
    2221:0   line 61, col 16 to line 61, col 31 of module ReadersWriters: 256
    2221:0   line 46, col 8 to line 46, col 40 of module ReadersWriters: 128
    2221:0   |line 46, col 19 to line 46, col 40 of module ReadersWriters: 128
    2221:0   ||line 46, col 19 to line 46, col 25 of module ReadersWriters: 128
    2775:0   ||line 46, col 34 to line 46, col 40 of module ReadersWriters: 128:452
    2221:0   |||line 46, col 35 to line 46, col 39 of module ReadersWriters: 128
    2221:0   line 47, col 8 to line 47, col 31 of module ReadersWriters: 128
    2221:0   line 48, col 8 to line 48, col 24 of module ReadersWriters: 128
    2221:0   line 61, col 41 to line 61, col 45 of module ReadersWriters: 128
    2221:0   line 62, col 16 to line 62, col 32 of module ReadersWriters: 128
    2221:0   line 51, col 8 to line 51, col 19 of module ReadersWriters: 160
    2221:0   |line 51, col 8 to line 51, col 14 of module ReadersWriters: 128
    2221:0   |line 51, col 18 to line 51, col 19 of module ReadersWriters: 128
    2221:0   line 52, col 8 to line 52, col 40 of module ReadersWriters: 32
    2221:0   |line 52, col 19 to line 52, col 40 of module ReadersWriters: 32
    2221:0   ||line 52, col 19 to line 52, col 25 of module ReadersWriters: 32
    2775:0   ||line 52, col 34 to line 52, col 40 of module ReadersWriters: 32:1812
    2221:0   |||line 52, col 35 to line 52, col 39 of module ReadersWriters: 32
    2221:0   line 53, col 8 to line 53, col 31 of module ReadersWriters: 32
    2221:0   line 54, col 8 to line 54, col 24 of module ReadersWriters: 32
    2221:0   line 62, col 43 to line 62, col 47 of module ReadersWriters: 32
    2772:0 <Stop line 71, col 1 to line 71, col 4 of module ReadersWriters>: 0:390
    2221:0   line 65, col 8 to line 65, col 24 of module ReadersWriters: 390
    2221:0   line 66, col 13 to line 66, col 40 of module ReadersWriters: 260
    2221:0   line 67, col 13 to line 67, col 42 of module ReadersWriters: 260
    2221:0   line 68, col 13 to line 68, col 40 of module ReadersWriters: 130
    2221:0   line 69, col 13 to line 69, col 42 of module ReadersWriters: 130
    2221:0   line 71, col 58 to line 71, col 62 of module ReadersWriters: 390
    2221:0   line 71, col 22 to line 71, col 41 of module ReadersWriters: 390
    2774:0 <TypeOK line 104, col 1 to line 104, col 6 of module ReadersWriters>
    2221:0   line 105, col 5 to line 107, col 55 of module ReadersWriters: 390
    2774:0 <Safety line 109, col 1 to line 109, col 6 of module ReadersWriters>
    2221:0   line 110, col 5 to line 111, col 32 of module ReadersWriters: 390
    2221:0   |line 110, col 8 to line 110, col 40 of module ReadersWriters: 390
    2221:0   ||line 110, col 10 to line 110, col 39 of module ReadersWriters: 390
    2221:0   |||line 110, col 10 to line 110, col 22 of module ReadersWriters: 390
    2221:0   |||line 110, col 27 to line 110, col 39 of module ReadersWriters: 195
    2221:0   |line 111, col 8 to line 111, col 32 of module ReadersWriters: 390
    2202:0 End of statistics.
    2199:0 935 states generated, 390 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 9.
    2268:0 The average outdegree of the complete state graph is 1 (minimum is 0, the maximum 4 and the 95th percentile is 3).
---*)
