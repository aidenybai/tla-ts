(*---
description: -coverage counts PaxosCommit and the refinement of TCommit that it states.
source: tlaplus/Examples specifications/transaction_commit/PaxosCommit.tla
outcome: success
config: |
  CONSTANTS
    RM = {r1}
    Acceptor = {a1, a2, a3}
    Majority = {{a1, a2}, {a1, a3}, {a2, a3}}
    Ballot = {0}
  SPECIFICATION PCSpec
  INVARIANT PCTypeOK
  PROPERTY Refines
  CHECK_DEADLOCK FALSE
args:
  - -coverage
  - "9999"
includes:
  - PaxosCommit.tla
  - TCommit.tla
---*)
---- MODULE paxos_commit ----
EXTENDS PaxosCommit
Refines == TC!TCSpec
====

(*--- recorded
all:
  exit: 0
  transcript: |-
    2190:0 Finished computing initial states: 1 distinct state generated at <date>.
    2193:0 Model checking completed. No error has been found.
      Estimates of the probability that TLC did not check all reachable states
      because two distinct states had the same fingerprint:
      calculated (optimistic):  val = 1.6E-16
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <msgs line 82, col 3 to line 82, col 6 of module PaxosCommit>: 24
    2779:0 <rmState line 79, col 3 to line 79, col 9 of module PaxosCommit>: 3
    2779:0 <aState line 80, col 3 to line 80, col 8 of module PaxosCommit>: 15
    2773:0 <PCInit line 96, col 1 to line 96, col 6 of module PaxosCommit>: 1:1
    2775:0   line 97, col 16 to line 97, col 40 of module PaxosCommit: 1:1
    2221:0   |line 97, col 24 to line 97, col 25 of module PaxosCommit: 1
    2775:0   line 98, col 16 to line 100, col 68 of module PaxosCommit: 1:1
    2775:0   |line 99, col 18 to line 100, col 67 of module PaxosCommit: 1:3
    2221:0   ||line 100, col 25 to line 100, col 66 of module PaxosCommit: 3
    2221:0   ||line 99, col 26 to line 99, col 33 of module PaxosCommit: 1
    2221:0   |line 98, col 25 to line 98, col 26 of module PaxosCommit: 1
    2221:0   line 101, col 6 to line 101, col 14 of module PaxosCommit: 1
    2775:0   |line 101, col 13 to line 101, col 14 of module PaxosCommit: 1:7
    2772:0 <RMPrepare line 114, col 1 to line 114, col 13 of module PaxosCommit>: 1:1
    2221:0   line 119, col 6 to line 119, col 28 of module PaxosCommit: 30
    2221:0   |line 119, col 6 to line 119, col 16 of module PaxosCommit: 29
    2221:0   line 120, col 6 to line 120, col 51 of module PaxosCommit: 1
    2221:0   line 106, col 12 to line 106, col 32 of module PaxosCommit: 1
    2221:0   |line 106, col 20 to line 106, col 32 of module PaxosCommit: 1
    2221:0   ||line 106, col 20 to line 106, col 23 of module PaxosCommit: 1
    2775:0   ||line 106, col 30 to line 106, col 32 of module PaxosCommit: 1:14
    2221:0   |||line 106, col 31 to line 106, col 31 of module PaxosCommit: 1
    2221:0   line 121, col 11 to line 121, col 73 of module PaxosCommit: 1
    2221:0   line 122, col 6 to line 122, col 21 of module PaxosCommit: 1
    2772:0 <RMChooseToAbort line 124, col 1 to line 124, col 19 of module PaxosCommit>: 1:1
    2221:0   line 130, col 6 to line 130, col 28 of module PaxosCommit: 30
    2221:0   |line 130, col 6 to line 130, col 16 of module PaxosCommit: 29
    2221:0   line 131, col 6 to line 131, col 50 of module PaxosCommit: 1
    2221:0   line 106, col 12 to line 106, col 32 of module PaxosCommit: 1
    2221:0   |line 106, col 20 to line 106, col 32 of module PaxosCommit: 1
    2221:0   ||line 106, col 20 to line 106, col 23 of module PaxosCommit: 1
    2775:0   ||line 106, col 30 to line 106, col 32 of module PaxosCommit: 1:14
    2221:0   |||line 106, col 31 to line 106, col 31 of module PaxosCommit: 1
    2221:0   line 132, col 11 to line 132, col 72 of module PaxosCommit: 1
    2221:0   line 133, col 6 to line 133, col 21 of module PaxosCommit: 1
    2772:0 <RMRcvCommitMsg line 135, col 1 to line 135, col 18 of module PaxosCommit>: 3:8
    2221:0   line 142, col 6 to line 142, col 33 of module PaxosCommit: 37
    2221:0   |line 142, col 6 to line 142, col 24 of module PaxosCommit: 29
    2221:0   |line 142, col 30 to line 142, col 33 of module PaxosCommit: 29
    2221:0   line 143, col 6 to line 143, col 52 of module PaxosCommit: 8
    2221:0   line 144, col 6 to line 144, col 31 of module PaxosCommit: 8
    2772:0 <RMRcvAbortMsg line 146, col 1 to line 146, col 17 of module PaxosCommit>: 0:4
    2221:0   line 151, col 6 to line 151, col 32 of module PaxosCommit: 33
    2221:0   |line 151, col 6 to line 151, col 23 of module PaxosCommit: 29
    2221:0   |line 151, col 29 to line 151, col 32 of module PaxosCommit: 29
    2221:0   line 152, col 6 to line 152, col 50 of module PaxosCommit: 4
    2221:0   line 153, col 6 to line 153, col 31 of module PaxosCommit: 4
    2772:0 <Decide line 207, col 1 to line 207, col 6 of module PaxosCommit>: 6:30
    2221:0   line 219, col 29 to line 220, col 73 of module PaxosCommit: 153
    2221:0   |line 219, col 29 to line 220, col 64 of module PaxosCommit: 117
    2221:0   |line 220, col 70 to line 220, col 73 of module PaxosCommit: 117
    2221:0   line 219, col 24 to line 219, col 25 of module PaxosCommit: 87
    2221:0   line 218, col 21 to line 218, col 26 of module PaxosCommit: 29
    2221:0   line 218, col 36 to line 218, col 43 of module PaxosCommit: 29
    2221:0   line 221, col 39 to line 221, col 40 of module PaxosCommit: 29
    2221:0   line 221, col 26 to line 221, col 27 of module PaxosCommit: 29
    2221:0   line 106, col 12 to line 106, col 32 of module PaxosCommit: 18
    2221:0   |line 106, col 20 to line 106, col 32 of module PaxosCommit: 18
    2221:0   ||line 106, col 20 to line 106, col 23 of module PaxosCommit: 18
    2775:0   ||line 106, col 30 to line 106, col 32 of module PaxosCommit: 18:36
    2221:0   |||line 106, col 31 to line 106, col 31 of module PaxosCommit: 18
    2221:0   line 222, col 21 to line 222, col 39 of module PaxosCommit: 18
    2221:0   line 219, col 29 to line 220, col 73 of module PaxosCommit: 132
    2221:0   |line 219, col 29 to line 220, col 64 of module PaxosCommit: 108
    2221:0   |line 220, col 70 to line 220, col 73 of module PaxosCommit: 108
    2221:0   line 219, col 24 to line 219, col 25 of module PaxosCommit: 87
    2221:0   line 218, col 21 to line 218, col 26 of module PaxosCommit: 29
    2221:0   line 218, col 36 to line 218, col 43 of module PaxosCommit: 29
    2221:0   line 223, col 39 to line 223, col 40 of module PaxosCommit: 29
    2221:0   line 223, col 26 to line 223, col 27 of module PaxosCommit: 29
    2221:0   line 106, col 12 to line 106, col 32 of module PaxosCommit: 12
    2221:0   |line 106, col 20 to line 106, col 32 of module PaxosCommit: 12
    2221:0   ||line 106, col 20 to line 106, col 23 of module PaxosCommit: 12
    2775:0   ||line 106, col 30 to line 106, col 32 of module PaxosCommit: 12:24
    2221:0   |||line 106, col 31 to line 106, col 31 of module PaxosCommit: 12
    2221:0   line 224, col 21 to line 224, col 38 of module PaxosCommit: 12
    2221:0   line 225, col 6 to line 225, col 34 of module PaxosCommit: 30
    2772:0 <Phase1b line 230, col 1 to line 230, col 12 of module PaxosCommit>: 0:0
    2221:0   line 232, col 8 to line 232, col 25 of module PaxosCommit: 273
    2221:0   line 234, col 8 to line 234, col 59 of module PaxosCommit: 0
    2221:0   line 106, col 12 to line 106, col 32 of module PaxosCommit: 0
    2221:0   line 241, col 8 to line 241, col 24 of module PaxosCommit: 0
    2221:0   line 231, col 12 to line 231, col 15 of module PaxosCommit: 87
    2772:0 <Phase2b line 243, col 1 to line 243, col 12 of module PaxosCommit>: 17:84
    2221:0   line 245, col 11 to line 245, col 28 of module PaxosCommit: 357
    2221:0   |line 245, col 11 to line 245, col 16 of module PaxosCommit: 273
    2221:0   line 246, col 11 to line 246, col 44 of module PaxosCommit: 84
    2221:0   line 247, col 11 to line 249, col 62 of module PaxosCommit: 84
    2221:0   line 106, col 12 to line 106, col 32 of module PaxosCommit: 84
    2221:0   |line 106, col 20 to line 106, col 32 of module PaxosCommit: 84
    2221:0   ||line 106, col 20 to line 106, col 23 of module PaxosCommit: 84
    2775:0   ||line 106, col 30 to line 106, col 32 of module PaxosCommit: 84:168
    2221:0   |||line 106, col 31 to line 106, col 31 of module PaxosCommit: 84
    2221:0   line 250, col 16 to line 251, col 45 of module PaxosCommit: 84
    2221:0   line 244, col 15 to line 244, col 18 of module PaxosCommit: 87
    2221:0   line 252, col 6 to line 252, col 22 of module PaxosCommit: 84
    2772:0 <PCNext line 254, col 1 to line 254, col 6 of module PaxosCommit (259 6 259 78)>: 0:0
    2221:0   line 106, col 12 to line 106, col 32 of module PaxosCommit: 0
    2221:0   line 171, col 6 to line 171, col 34 of module PaxosCommit: 0
    2221:0   line 106, col 12 to line 106, col 32 of module PaxosCommit: 0
    2221:0   line 205, col 6 to line 205, col 34 of module PaxosCommit: 0
    2221:0   line 259, col 17 to line 259, col 28 of module PaxosCommit: 29
    2221:0   line 259, col 38 to line 259, col 39 of module PaxosCommit: 29
    2774:0 <PCTypeOK line 84, col 1 to line 84, col 8 of module PaxosCommit>
    2221:0   line 90, col 3 to line 94, col 28 of module PaxosCommit: 29
    2221:0   |line 90, col 6 to line 90, col 72 of module PaxosCommit: 29
    2221:0   |line 91, col 6 to line 93, col 79 of module PaxosCommit: 29
    2221:0   ||line 91, col 6 to line 91, col 11 of module PaxosCommit: 29
    2221:0   ||line 91, col 18 to line 93, col 79 of module PaxosCommit: 29
    2221:0   |||line 91, col 19 to line 91, col 20 of module PaxosCommit: 29
    2221:0   |||line 91, col 25 to line 93, col 78 of module PaxosCommit: 29
    2221:0   ||||line 91, col 26 to line 91, col 33 of module PaxosCommit: 29
    2221:0   ||||line 91, col 38 to line 93, col 77 of module PaxosCommit: 29
    2221:0   |||||line 91, col 39 to line 91, col 51 of module PaxosCommit: 29
    2221:0   |||||line 92, col 46 to line 92, col 61 of module PaxosCommit: 29
    2221:0   ||||||line 92, col 46 to line 92, col 51 of module PaxosCommit: 29
    2775:0   ||||||line 92, col 58 to line 92, col 61 of module PaxosCommit: 29:58
    2221:0   |||||||line 92, col 59 to line 92, col 60 of module PaxosCommit: 29
    2221:0   |||||line 93, col 39 to line 93, col 76 of module PaxosCommit: 29
    2221:0   |line 94, col 6 to line 94, col 28 of module PaxosCommit: 29
    2774:0 <Action line 278, col 1 to line 278, col 22 of module PaxosCommit>
    2221:0   line 278, col 1 to line 278, col 22 of module PaxosCommit: 1
    2221:0   line 278, col 1 to line 278, col 22 of module PaxosCommit: 1
    2221:0   line 11, col 13 to line 11, col 47 of module TCommit: 1
    2221:0   |line 11, col 13 to line 11, col 19 of module TCommit: 1
    2775:0   |line 11, col 23 to line 11, col 47 of module TCommit: 1:1
    2221:0   ||line 11, col 31 to line 11, col 32 of module TCommit: 1
    2774:0 <Action line 278, col 1 to line 278, col 22 of module PaxosCommit>
    2221:0   line 278, col 1 to line 278, col 22 of module PaxosCommit: 128
    2221:0   line 278, col 1 to line 278, col 22 of module PaxosCommit: 475
    2221:0   line 46, col 23 to line 46, col 38 of module TCommit: 128
    2221:0   |line 46, col 24 to line 46, col 29 of module TCommit: 128
    2221:0   ||line 41, col 11 to line 41, col 50 of module TCommit: 128
    2221:0   |||line 41, col 26 to line 41, col 50 of module TCommit: 128
    2221:0   ||||line 41, col 26 to line 41, col 36 of module TCommit: 128
    2221:0   |||||line 31, col 16 to line 32, col 64 of module TCommit: 128
    2221:0   ||||||line 31, col 19 to line 31, col 41 of module TCommit: 128
    2221:0   ||||||line 32, col 19 to line 32, col 64 of module TCommit: 2
    2221:0   |||||line 41, col 34 to line 41, col 35 of module TCommit: 128
    2221:0   ||||line 41, col 41 to line 41, col 50 of module TCommit: 127
    2221:0   |||||line 34, col 16 to line 39, col 66 of module TCommit: 127
    2221:0   ||||||line 34, col 19 to line 36, col 68 of module TCommit: 127
    2221:0   |||||||line 34, col 22 to line 34, col 45 of module TCommit: 127
    2221:0   |||||||line 35, col 22 to line 35, col 30 of module TCommit: 52
    2221:0   |||||||line 36, col 22 to line 36, col 68 of module TCommit: 52
    2221:0   ||||||line 37, col 19 to line 39, col 66 of module TCommit: 123
    2221:0   |||||||line 37, col 22 to line 37, col 60 of module TCommit: 123
    2221:0   |||||||line 38, col 22 to line 38, col 33 of module TCommit: 49
    2221:0   |||||||line 39, col 22 to line 39, col 66 of module TCommit: 49
    2221:0   |||||line 41, col 48 to line 41, col 49 of module TCommit: 127
    2221:0   |||line 41, col 21 to line 41, col 22 of module TCommit: 128
    2221:0   |line 46, col 32 to line 46, col 38 of module TCommit: 244
    2202:0 End of statistics.
    2199:0 129 states generated, 29 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 7.
    2268:0 The average outdegree of the complete state graph is 1 (minimum is 0, the maximum 3 and the 95th percentile is 3).
---*)
