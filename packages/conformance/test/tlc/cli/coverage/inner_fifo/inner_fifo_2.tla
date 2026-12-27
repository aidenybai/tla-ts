(*---
description: -coverage counts InnerFIFO with a queue limit of 2. The spec uses EXCEPT, sequences and a CONSTRAINT.
source: tlaplus/Examples specifications/SpecifyingSystems/FIFO/MCInnerFIFO.tla
outcome: success
config: |
  CONSTANTS
    Message = {m1, m2}
    qLen = 2
  SPECIFICATION Spec
  CONSTRAINT qConstraint
  INVARIANT TypeInvariant
args:
  - -coverage
  - "9999"
includes:
  - MCInnerFIFO.tla
  - InnerFIFOInstanced.tla
---*)
---- MODULE inner_fifo_2 ----
EXTENDS MCInnerFIFO
====

(*--- recorded
all:
  exit: 0
  transcript: |-
    2269:0 Computed 2 initial states...
    2269:0 Computed 4 initial states...
    2269:0 Computed 8 initial states...
    2190:0 Finished computing initial states: 16 distinct states generated at <date>.
    2193:0 Model checking completed. No error has been found.
      Estimates of the probability that TLC did not check all reachable states
      because two distinct states had the same fingerprint:
      calculated (optimistic):  val = 8.4E-15
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <out line 12, col 15 to line 12, col 17 of module InnerFIFOInstanced>: 8
    2779:0 <q line 12, col 20 to line 12, col 20 of module InnerFIFOInstanced>: 7
    2779:0 <in line 12, col 11 to line 12, col 12 of module InnerFIFOInstanced>: 8
    2773:0 <Init line 71, col 1 to line 71, col 4 of module InnerFIFOInstanced>: 16:16
    2775:0   line 32, col 34 to line 32, col 78 of module InnerFIFOInstanced: 1:24
    2221:0   |line 32, col 35 to line 32, col 47 of module InnerFIFOInstanced: 1
    2775:0   |line 32, col 51 to line 32, col 62 of module InnerFIFOInstanced: 1:7
    2775:0   |line 32, col 66 to line 32, col 77 of module InnerFIFOInstanced: 1:13
    2221:0   line 35, col 21 to line 35, col 35 of module InnerFIFOInstanced: 8
    2775:0   line 52, col 36 to line 52, col 80 of module InnerFIFOInstanced: 4:96
    2221:0   |line 52, col 37 to line 52, col 49 of module InnerFIFOInstanced: 4
    2775:0   |line 52, col 53 to line 52, col 64 of module InnerFIFOInstanced: 4:28
    2775:0   |line 52, col 68 to line 52, col 79 of module InnerFIFOInstanced: 4:52
    2221:0   line 55, col 22 to line 55, col 38 of module InnerFIFOInstanced: 32
    2221:0   line 73, col 12 to line 73, col 20 of module InnerFIFOInstanced: 16
    2772:0 <SSend line 79, col 1 to line 79, col 10 of module InnerFIFOInstanced>: 176:240
    2221:0   line 37, col 23 to line 37, col 37 of module InnerFIFOInstanced: 928
    2221:0   |line 37, col 23 to line 37, col 28 of module InnerFIFOInstanced: 688
    2221:0   |line 37, col 32 to line 37, col 37 of module InnerFIFOInstanced: 688
    2221:0   line 38, col 23 to line 38, col 64 of module InnerFIFOInstanced: 240
    2221:0   line 79, col 32 to line 79, col 34 of module InnerFIFOInstanced: 240
    2221:0   line 80, col 20 to line 80, col 39 of module InnerFIFOInstanced: 240
    2772:0 <BufRcv line 82, col 1 to line 82, col 6 of module InnerFIFOInstanced>: 80:224
    2221:0   line 40, col 23 to line 40, col 37 of module InnerFIFOInstanced: 568
    2221:0   |line 40, col 23 to line 40, col 28 of module InnerFIFOInstanced: 344
    2221:0   |line 40, col 32 to line 40, col 37 of module InnerFIFOInstanced: 344
    2221:0   line 41, col 23 to line 41, col 53 of module InnerFIFOInstanced: 224
    2221:0   line 83, col 14 to line 83, col 35 of module InnerFIFOInstanced: 224
    2221:0   line 84, col 14 to line 84, col 26 of module InnerFIFOInstanced: 224
    2772:0 <BufSend line 86, col 1 to line 86, col 7 of module InnerFIFOInstanced>: 72:144
    2221:0   line 86, col 15 to line 86, col 23 of module InnerFIFOInstanced: 488
    2221:0   |line 86, col 15 to line 86, col 15 of module InnerFIFOInstanced: 344
    2221:0   |line 86, col 19 to line 86, col 23 of module InnerFIFOInstanced: 344
    2221:0   line 57, col 24 to line 57, col 40 of module InnerFIFOInstanced: 432
    2221:0   |line 57, col 24 to line 57, col 30 of module InnerFIFOInstanced: 288
    2221:0   |line 57, col 34 to line 57, col 40 of module InnerFIFOInstanced: 288
    2221:0   line 58, col 24 to line 58, col 67 of module InnerFIFOInstanced: 144
    2221:0   line 87, col 28 to line 87, col 34 of module InnerFIFOInstanced: 144
    2221:0   line 88, col 15 to line 88, col 26 of module InnerFIFOInstanced: 144
    2221:0   line 89, col 15 to line 89, col 26 of module InnerFIFOInstanced: 144
    2772:0 <RRcv line 91, col 1 to line 91, col 4 of module InnerFIFOInstanced>: 0:168
    2221:0   line 60, col 24 to line 60, col 40 of module InnerFIFOInstanced: 512
    2221:0   |line 60, col 24 to line 60, col 30 of module InnerFIFOInstanced: 344
    2221:0   |line 60, col 34 to line 60, col 40 of module InnerFIFOInstanced: 344
    2221:0   line 61, col 24 to line 61, col 56 of module InnerFIFOInstanced: 168
    2221:0   line 92, col 12 to line 92, col 30 of module InnerFIFOInstanced: 168
    2774:0 <TypeInvariant line 75, col 1 to line 75, col 13 of module InnerFIFOInstanced>
    2221:0   line 75, col 20 to line 77, col 40 of module InnerFIFOInstanced: 472
    2778:0 <qConstraint line 28, col 1 to line 28, col 11 of module MCInnerFIFO>: 664:792
    2221:0   line 28, col 16 to line 28, col 31 of module MCInnerFIFO: 792
    2202:0 End of statistics.
    2199:0 792 states generated, 344 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 9.
    2268:0 The average outdegree of the complete state graph is 1 (minimum is 0, the maximum 3 and the 95th percentile is 3).
---*)
