(*---
description: -coverage counts AlternatingBit with a message queue limit of 2. The spec uses fair actions, a refinement through an instance and a leads-to property.
source: tlaplus/Examples specifications/SpecifyingSystems/TLC/MCAlternatingBit.tla
outcome: success
config: |
  CONSTANTS
    Data = {d1, d2}
    msgQLen = 2
    ackQLen = 1
  SPECIFICATION ABSpec
  INVARIANT ABTypeInv
  CONSTRAINT SeqConstraint
  PROPERTIES ABCSpec SentLeadsToRcvd
args:
  - -coverage
  - "9999"
includes:
  - MCAlternatingBit.tla
  - AlternatingBit.tla
  - ABCorrectness.tla
---*)
---- MODULE alternating_bit_2 ----
EXTENDS MCAlternatingBit
====

(*--- recorded
all:
  exit: 0
  transcript: |-
    2212:0 Implied-temporal checking--satisfiability problem has 3 branches.
    2269:0 Computed 2 initial states...
    2269:0 Computed 4 initial states...
    2190:0 Finished computing initial states: 8 distinct states generated at <date>.
    2192:0 Checking 3 branches of temporal properties for the complete state space with 444 total distinct states at (<date>)
    2267:0 Finished checking temporal properties in <time> at <date>
    2193:0 Model checking completed. No error has been found.
      Estimates of the probability that TLC did not check all reachable states
      because two distinct states had the same fingerprint:
      calculated (optimistic):  val = 4.9E-15
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <ackQ line 5, col 11 to line 5, col 14 of module AlternatingBit>: 3
    2779:0 <sent line 9, col 11 to line 9, col 14 of module AlternatingBit>: 2
    2779:0 <sAck line 7, col 11 to line 7, col 14 of module AlternatingBit>: 2
    2779:0 <sBit line 6, col 11 to line 6, col 14 of module AlternatingBit>: 2
    2779:0 <rBit line 8, col 11 to line 8, col 14 of module AlternatingBit>: 2
    2779:0 <rcvd line 10, col 11 to line 10, col 14 of module AlternatingBit>: 2
    2779:0 <msgQ line 4, col 11 to line 4, col 14 of module AlternatingBit>: 17
    2773:0 <ABInit line 12, col 1 to line 12, col 6 of module AlternatingBit>: 8:8
    2221:0   line 12, col 14 to line 12, col 25 of module AlternatingBit: 1
    2221:0   line 13, col 14 to line 13, col 25 of module AlternatingBit: 1
    2775:0   line 14, col 14 to line 14, col 28 of module AlternatingBit: 1:3
    2221:0   line 15, col 14 to line 15, col 24 of module AlternatingBit: 2
    2221:0   line 16, col 14 to line 16, col 24 of module AlternatingBit: 2
    2221:0   line 17, col 14 to line 17, col 26 of module AlternatingBit: 2
    2221:0   line 18, col 14 to line 18, col 26 of module AlternatingBit: 8
    2221:0   |line 18, col 23 to line 18, col 26 of module AlternatingBit: 4
    2772:0 <SndNewValue line 28, col 1 to line 28, col 14 of module AlternatingBit>: 16:64
    2221:0   line 29, col 6 to line 29, col 16 of module AlternatingBit: 376
    2221:0   |line 29, col 6 to line 29, col 9 of module AlternatingBit: 312
    2221:0   |line 29, col 13 to line 29, col 16 of module AlternatingBit: 312
    2221:0   line 30, col 6 to line 30, col 14 of module AlternatingBit: 64
    2221:0   line 31, col 6 to line 31, col 21 of module AlternatingBit: 64
    2221:0   line 32, col 6 to line 32, col 39 of module AlternatingBit: 64
    2221:0   line 33, col 6 to line 33, col 41 of module AlternatingBit: 64
    2772:0 <ReSndMsg line 35, col 1 to line 35, col 8 of module AlternatingBit>: 16:124
    2221:0   line 36, col 6 to line 36, col 16 of module AlternatingBit: 280
    2221:0   |line 36, col 6 to line 36, col 9 of module AlternatingBit: 156
    2221:0   |line 36, col 13 to line 36, col 16 of module AlternatingBit: 156
    2221:0   line 37, col 6 to line 37, col 41 of module AlternatingBit: 124
    2221:0   line 38, col 6 to line 38, col 53 of module AlternatingBit: 124
    2772:0 <RcvMsg line 40, col 1 to line 40, col 6 of module AlternatingBit>: 16:112
    2221:0   line 41, col 6 to line 41, col 16 of module AlternatingBit: 268
    2221:0   |line 41, col 6 to line 41, col 9 of module AlternatingBit: 156
    2221:0   |line 41, col 13 to line 41, col 16 of module AlternatingBit: 156
    2221:0   line 42, col 6 to line 42, col 23 of module AlternatingBit: 112
    2221:0   line 43, col 6 to line 43, col 26 of module AlternatingBit: 112
    2221:0   line 44, col 6 to line 44, col 26 of module AlternatingBit: 112
    2221:0   line 45, col 6 to line 45, col 41 of module AlternatingBit: 112
    2772:0 <SndAck line 47, col 1 to line 47, col 6 of module AlternatingBit>: 52:156
    2221:0   line 47, col 14 to line 47, col 39 of module AlternatingBit: 156
    2221:0   line 48, col 14 to line 48, col 61 of module AlternatingBit: 156
    2772:0 <RcvAck line 50, col 1 to line 50, col 6 of module AlternatingBit>: 8:80
    2221:0   line 50, col 14 to line 50, col 25 of module AlternatingBit: 236
    2221:0   |line 50, col 14 to line 50, col 17 of module AlternatingBit: 156
    2221:0   |line 50, col 21 to line 50, col 25 of module AlternatingBit: 156
    2221:0   line 51, col 14 to line 51, col 31 of module AlternatingBit: 80
    2221:0   line 52, col 14 to line 52, col 31 of module AlternatingBit: 80
    2221:0   line 53, col 14 to line 53, col 55 of module AlternatingBit: 80
    2772:0 <LoseMsg line 62, col 1 to line 62, col 7 of module AlternatingBit>: 32:168
    2221:0   line 56, col 7 to line 56, col 15 of module AlternatingBit: 268
    2221:0   |line 56, col 7 to line 56, col 7 of module AlternatingBit: 156
    2221:0   |line 56, col 11 to line 56, col 15 of module AlternatingBit: 156
    2221:0   line 58, col 11 to line 59, col 62 of module AlternatingBit: 168
    2775:0   |line 58, col 16 to line 59, col 62 of module AlternatingBit: 168:112
    2221:0   ||line 58, col 41 to line 59, col 60 of module AlternatingBit: 112
    2221:0   |||line 58, col 44 to line 58, col 48 of module AlternatingBit: 112
    2221:0   |||line 58, col 55 to line 58, col 58 of module AlternatingBit: 56
    2221:0   |||line 59, col 55 to line 59, col 60 of module AlternatingBit: 56
    2221:0   ||line 58, col 23 to line 58, col 35 of module AlternatingBit: 168
    2221:0   line 57, col 16 to line 57, col 24 of module AlternatingBit: 112
    2221:0   line 60, col 7 to line 60, col 48 of module AlternatingBit: 168
    2221:0   line 62, col 17 to line 62, col 20 of module AlternatingBit: 156
    2221:0   line 62, col 26 to line 62, col 39 of module AlternatingBit: 168
    2772:0 <LoseAck line 64, col 1 to line 64, col 7 of module AlternatingBit>: 0:80
    2221:0   line 56, col 7 to line 56, col 15 of module AlternatingBit: 236
    2221:0   |line 56, col 7 to line 56, col 7 of module AlternatingBit: 156
    2221:0   |line 56, col 11 to line 56, col 15 of module AlternatingBit: 156
    2221:0   line 57, col 7 to line 59, col 62 of module AlternatingBit: 80
    2221:0   line 60, col 7 to line 60, col 48 of module AlternatingBit: 80
    2221:0   line 64, col 17 to line 64, col 20 of module AlternatingBit: 156
    2221:0   line 64, col 26 to line 64, col 39 of module AlternatingBit: 80
    2774:0 <ABTypeInv line 20, col 1 to line 20, col 9 of module AlternatingBit>
    2221:0   line 20, col 14 to line 26, col 29 of module AlternatingBit: 288
    2778:0 <SeqConstraint line 8, col 1 to line 8, col 13 of module MCAlternatingBit>: 648:792
    2221:0   line 8, col 18 to line 9, col 42 of module MCAlternatingBit: 792
    2221:0   |line 8, col 21 to line 8, col 42 of module MCAlternatingBit: 792
    2221:0   |line 9, col 21 to line 9, col 42 of module MCAlternatingBit: 728
    2774:0 <Action line 4, col 1 to line 4, col 22 of module MCAlternatingBit>
    2221:0   line 4, col 1 to line 4, col 22 of module MCAlternatingBit: 8
    2221:0   line 6, col 15 to line 6, col 29 of module ABCorrectness: 8
    2774:0 <Action line 4, col 1 to line 4, col 22 of module MCAlternatingBit>
    2221:0   line 4, col 1 to line 4, col 22 of module MCAlternatingBit: 8
    2221:0   line 4, col 1 to line 4, col 22 of module MCAlternatingBit: 8
    2221:0   line 7, col 15 to line 7, col 25 of module ABCorrectness: 8
    2774:0 <Action line 4, col 1 to line 4, col 22 of module MCAlternatingBit>
    2221:0   line 4, col 1 to line 4, col 22 of module MCAlternatingBit: 8
    2221:0   line 4, col 1 to line 4, col 22 of module MCAlternatingBit: 8
    2221:0   line 8, col 15 to line 8, col 25 of module ABCorrectness: 8
    2774:0 <Action line 4, col 1 to line 4, col 22 of module MCAlternatingBit>
    2221:0   line 4, col 1 to line 4, col 22 of module MCAlternatingBit: 8
    2221:0   line 4, col 1 to line 4, col 22 of module MCAlternatingBit: 8
    2221:0   line 9, col 15 to line 9, col 27 of module ABCorrectness: 8
    2774:0 <Action line 4, col 1 to line 4, col 22 of module MCAlternatingBit>
    2221:0   line 4, col 1 to line 4, col 22 of module MCAlternatingBit: 8
    2221:0   line 4, col 1 to line 4, col 22 of module MCAlternatingBit: 8
    2221:0   line 10, col 15 to line 10, col 27 of module ABCorrectness: 8
    2774:0 <Action line 4, col 1 to line 4, col 22 of module MCAlternatingBit>
    2221:0   line 4, col 1 to line 4, col 22 of module MCAlternatingBit: 1464
    2221:0   line 4, col 1 to line 4, col 22 of module MCAlternatingBit: 2516
    2221:0   line 4, col 1 to line 4, col 22 of module MCAlternatingBit: 2284
    2221:0   line 4, col 1 to line 4, col 22 of module MCAlternatingBit: 2400
    2221:0   line 4, col 1 to line 4, col 22 of module MCAlternatingBit: 1704
    2221:0   line 4, col 1 to line 4, col 22 of module MCAlternatingBit: 748
    2221:0   line 39, col 25 to line 39, col 39 of module ABCorrectness: 748
    2221:0   |line 39, col 26 to line 39, col 32 of module ABCorrectness: 748
    2221:0   ||line 26, col 12 to line 27, col 33 of module ABCorrectness: 748
    2221:0   |||line 26, col 16 to line 26, col 46 of module ABCorrectness: 748
    2221:0   ||||line 26, col 32 to line 26, col 46 of module ABCorrectness: 1464
    2221:0   |||||line 12, col 20 to line 15, col 52 of module ABCorrectness: 1464
    2221:0   ||||||line 12, col 23 to line 12, col 33 of module ABCorrectness: 1464
    2221:0   ||||||line 13, col 23 to line 13, col 31 of module ABCorrectness: 304
    2221:0   ||||||line 14, col 23 to line 14, col 38 of module ABCorrectness: 168
    2221:0   ||||||line 15, col 23 to line 15, col 52 of module ABCorrectness: 128
    2221:0   |||||line 26, col 45 to line 26, col 45 of module ABCorrectness: 304
    2221:0   ||||line 26, col 25 to line 26, col 28 of module ABCorrectness: 748
    2221:0   |||line 27, col 16 to line 27, col 33 of module ABCorrectness: 684
    2221:0   ||||line 27, col 16 to line 27, col 22 of module ABCorrectness: 684
    2221:0   |||||line 17, col 12 to line 20, col 44 of module ABCorrectness: 684
    2221:0   ||||||line 17, col 15 to line 17, col 25 of module ABCorrectness: 684
    2221:0   ||||||line 18, col 15 to line 18, col 26 of module ABCorrectness: 400
    2221:0   ||||||line 19, col 15 to line 19, col 26 of module ABCorrectness: 32
    2221:0   ||||||line 20, col 15 to line 20, col 44 of module ABCorrectness: 64
    2221:0   ||||line 27, col 27 to line 27, col 33 of module ABCorrectness: 652
    2221:0   |||||line 22, col 12 to line 24, col 50 of module ABCorrectness: 652
    2221:0   ||||||line 22, col 15 to line 22, col 25 of module ABCorrectness: 652
    2221:0   ||||||line 23, col 15 to line 23, col 26 of module ABCorrectness: 180
    2221:0   ||||||line 24, col 15 to line 24, col 50 of module ABCorrectness: 24
    2221:0   |line 39, col 35 to line 39, col 39 of module ABCorrectness: 1280
    2202:0 End of statistics.
    2199:0 756 states generated, 148 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 9.
    2268:0 The average outdegree of the complete state graph is 1 (minimum is 0, the maximum 4 and the 95th percentile is 3).
---*)
