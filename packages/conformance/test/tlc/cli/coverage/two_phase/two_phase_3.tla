(*---
description: -coverage counts TwoPhase with a resource manager count of 3. The spec uses unions of record sets, EXCEPT and a growing set of messages.
source: tlaplus/Examples specifications/transaction_commit/TwoPhase.tla
outcome: success
config: |
  CONSTANT RM = {r1, r2, r3}
  INIT TPInit
  NEXT TPNext
  INVARIANTS TPTypeOK
args:
  - -coverage
  - "9999"
includes:
  - TwoPhase.tla
  - TCommit.tla
---*)
---- MODULE two_phase_3 ----
EXTENDS TwoPhase
====

(*--- recorded
all:
  exit: 0
  transcript: |-
    2190:0 Finished computing initial states: 1 distinct state generated at <date>.
    2193:0 Model checking completed. No error has been found.
      Estimates of the probability that TLC did not check all reachable states
      because two distinct states had the same fingerprint:
      calculated (optimistic):  val = 1.3E-14
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <msgs line 26, col 3 to line 26, col 6 of module TwoPhase>: 16
    2779:0 <rmState line 22, col 3 to line 22, col 9 of module TwoPhase>: 34
    2779:0 <tmState line 23, col 3 to line 23, col 9 of module TwoPhase>: 3
    2779:0 <tmPrepared line 24, col 3 to line 24, col 12 of module TwoPhase>: 8
    2773:0 <TPInit line 62, col 1 to line 62, col 6 of module TwoPhase>: 1:1
    2775:0   line 66, col 16 to line 66, col 40 of module TwoPhase: 1:3
    2221:0   |line 66, col 24 to line 66, col 25 of module TwoPhase: 1
    2775:0   line 68, col 6 to line 68, col 22 of module TwoPhase: 1:91
    2221:0   line 69, col 6 to line 69, col 14 of module TwoPhase: 1
    2775:0   |line 69, col 13 to line 69, col 14 of module TwoPhase: 1:8
    2772:0 <TMRcvPrepared line 75, col 1 to line 75, col 17 of module TwoPhase>: 21:96
    2221:0   line 79, col 6 to line 79, col 21 of module TwoPhase: 960
    2221:0   |line 79, col 6 to line 79, col 12 of module TwoPhase: 864
    2221:0   line 80, col 6 to line 80, col 46 of module TwoPhase: 288
    2221:0   |line 80, col 6 to line 80, col 37 of module TwoPhase: 192
    2221:0   |line 80, col 43 to line 80, col 46 of module TwoPhase: 192
    2221:0   line 81, col 6 to line 81, col 39 of module TwoPhase: 96
    2221:0   |line 81, col 20 to line 81, col 39 of module TwoPhase: 96
    2221:0   ||line 81, col 20 to line 81, col 29 of module TwoPhase: 96
    2775:0   ||line 81, col 36 to line 81, col 39 of module TwoPhase: 96:384
    2221:0   |||line 81, col 37 to line 81, col 38 of module TwoPhase: 96
    2221:0   line 82, col 6 to line 82, col 41 of module TwoPhase: 96
    2772:0 <TMCommit line 84, col 1 to line 84, col 8 of module TwoPhase>: 1:1
    2221:0   line 89, col 6 to line 89, col 21 of module TwoPhase: 289
    2221:0   |line 89, col 6 to line 89, col 12 of module TwoPhase: 288
    2221:0   line 90, col 6 to line 90, col 20 of module TwoPhase: 65
    2221:0   |line 90, col 6 to line 90, col 15 of module TwoPhase: 64
    2221:0   |line 90, col 19 to line 90, col 20 of module TwoPhase: 64
    2221:0   line 91, col 6 to line 91, col 27 of module TwoPhase: 1
    2221:0   line 92, col 6 to line 92, col 44 of module TwoPhase: 1
    2221:0   |line 92, col 14 to line 92, col 44 of module TwoPhase: 1
    2221:0   ||line 92, col 14 to line 92, col 17 of module TwoPhase: 1
    2775:0   ||line 92, col 24 to line 92, col 44 of module TwoPhase: 1:2
    2221:0   |||line 92, col 25 to line 92, col 43 of module TwoPhase: 1
    2221:0   line 93, col 6 to line 93, col 38 of module TwoPhase: 1
    2772:0 <TMAbort line 95, col 1 to line 95, col 7 of module TwoPhase>: 22:64
    2221:0   line 99, col 6 to line 99, col 21 of module TwoPhase: 352
    2221:0   |line 99, col 6 to line 99, col 12 of module TwoPhase: 288
    2221:0   line 100, col 6 to line 100, col 25 of module TwoPhase: 64
    2221:0   line 101, col 6 to line 101, col 43 of module TwoPhase: 64
    2221:0   |line 101, col 14 to line 101, col 43 of module TwoPhase: 64
    2221:0   ||line 101, col 14 to line 101, col 17 of module TwoPhase: 64
    2775:0   ||line 101, col 24 to line 101, col 43 of module TwoPhase: 64:128
    2221:0   |||line 101, col 25 to line 101, col 42 of module TwoPhase: 64
    2221:0   line 102, col 6 to line 102, col 38 of module TwoPhase: 64
    2772:0 <RMPrepare line 104, col 1 to line 104, col 13 of module TwoPhase>: 64:156
    2221:0   line 108, col 6 to line 108, col 28 of module TwoPhase: 1020
    2221:0   |line 108, col 6 to line 108, col 16 of module TwoPhase: 864
    2221:0   line 109, col 6 to line 109, col 51 of module TwoPhase: 156
    2221:0   line 110, col 6 to line 110, col 57 of module TwoPhase: 156
    2221:0   |line 110, col 14 to line 110, col 57 of module TwoPhase: 156
    2221:0   ||line 110, col 14 to line 110, col 17 of module TwoPhase: 156
    2775:0   ||line 110, col 24 to line 110, col 57 of module TwoPhase: 156:336
    2221:0   |||line 110, col 25 to line 110, col 56 of module TwoPhase: 156
    2221:0   line 111, col 6 to line 111, col 38 of module TwoPhase: 156
    2772:0 <RMChooseToAbort line 113, col 1 to line 113, col 19 of module TwoPhase>: 64:156
    2221:0   line 118, col 6 to line 118, col 28 of module TwoPhase: 1020
    2221:0   |line 118, col 6 to line 118, col 16 of module TwoPhase: 864
    2221:0   line 119, col 6 to line 119, col 50 of module TwoPhase: 156
    2221:0   line 120, col 6 to line 120, col 44 of module TwoPhase: 156
    2772:0 <RMRcvCommitMsg line 122, col 1 to line 122, col 18 of module TwoPhase>: 7:24
    2221:0   line 126, col 6 to line 126, col 33 of module TwoPhase: 888
    2221:0   |line 126, col 6 to line 126, col 24 of module TwoPhase: 864
    2221:0   |line 126, col 30 to line 126, col 33 of module TwoPhase: 864
    2221:0   line 127, col 6 to line 127, col 52 of module TwoPhase: 24
    2221:0   line 128, col 6 to line 128, col 44 of module TwoPhase: 24
    2772:0 <RMRcvAbortMsg line 130, col 1 to line 130, col 17 of module TwoPhase>: 108:648
    2221:0   line 134, col 6 to line 134, col 32 of module TwoPhase: 1512
    2221:0   |line 134, col 6 to line 134, col 23 of module TwoPhase: 864
    2221:0   |line 134, col 29 to line 134, col 32 of module TwoPhase: 864
    2221:0   line 135, col 6 to line 135, col 50 of module TwoPhase: 648
    2221:0   line 136, col 6 to line 136, col 44 of module TwoPhase: 648
    2774:0 <TPTypeOK line 53, col 1 to line 53, col 8 of module TwoPhase>
    2221:0   line 57, col 3 to line 60, col 27 of module TwoPhase: 288
    2202:0 End of statistics.
    2199:0 1146 states generated, 288 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 11.
    2268:0 The average outdegree of the complete state graph is 1 (minimum is 0, the maximum 7 and the 95th percentile is 3).
---*)
