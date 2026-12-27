(*---
description: -coverage counts each state again at each depth of -dfid.
ref: tlc2/tool/DFIDModelChecker.java
outcome: success
config: |
  INIT Init
  NEXT Next
  CHECK_DEADLOCK FALSE
  INVARIANTS Both Either
args:
  - -coverage
  - "9999"
  - -dfid
  - "6"
includes:
  - junction_chains.tla
---*)
---- MODULE depth_first ----
EXTENDS junction_chains
====

(*--- recorded
all:
  exit: 0
  transcript: |-
    2208:0 Finished computing initial states: 1 states generated, with 1 of them distinct.
    2205:0 Starting level 2: 1 states generated, 1 distinct states found.
    2205:0 Starting level 3: 2 states generated, 2 distinct states found.
    2205:0 Starting level 4: 4 states generated, 3 distinct states found.
    2205:0 Starting level 5: 8 states generated, 5 distinct states found.
    2205:0 Starting level 6: 16 states generated, 8 distinct states found.
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <x line 16, col 11 to line 16, col 11 of module junction_chains>: 0
    2779:0 <y line 16, col 14 to line 16, col 14 of module junction_chains>: 0
    2773:0 <Init line 17, col 1 to line 17, col 4 of module junction_chains>: 1:1
    2221:0   line 17, col 9 to line 17, col 22 of module junction_chains: 1
    2772:0 <Next line 18, col 1 to line 18, col 4 of module junction_chains>: 0:29
    2221:0   line 18, col 9 to line 18, col 35 of module junction_chains: 19
    2221:0   line 18, col 43 to line 18, col 62 of module junction_chains: 19
    2221:0   line 19, col 43 to line 19, col 47 of module junction_chains: 10
    2221:0   |line 19, col 43 to line 19, col 43 of module junction_chains: 19
    2221:0   line 19, col 52 to line 19, col 57 of module junction_chains: 10
    2221:0   line 19, col 62 to line 19, col 71 of module junction_chains: 10
    2774:0 <Both line 20, col 1 to line 20, col 4 of module junction_chains>
    2221:0   line 20, col 9 to line 20, col 43 of module junction_chains: 12
    2221:0   |line 20, col 11 to line 20, col 42 of module junction_chains: 12
    2221:0   ||line 20, col 11 to line 20, col 33 of module junction_chains: 12
    2221:0   |||line 20, col 11 to line 20, col 24 of module junction_chains: 12
    2221:0   ||||line 20, col 11 to line 20, col 15 of module junction_chains: 12
    2221:0   ||||line 20, col 20 to line 20, col 24 of module junction_chains: 10
    2221:0   |||line 20, col 29 to line 20, col 33 of module junction_chains: 6
    2221:0   ||line 20, col 38 to line 20, col 42 of module junction_chains: 3
    2774:0 <Either line 21, col 1 to line 21, col 6 of module junction_chains>
    2221:0   line 21, col 11 to line 21, col 42 of module junction_chains: 12
    2221:0   |line 21, col 11 to line 21, col 33 of module junction_chains: 12
    2221:0   ||line 21, col 11 to line 21, col 24 of module junction_chains: 12
    2221:0   |||line 21, col 11 to line 21, col 15 of module junction_chains: 12
    2221:0   |||line 21, col 20 to line 21, col 24 of module junction_chains: 10
    2221:0   ||line 21, col 29 to line 21, col 33 of module junction_chains: 6
    2221:0   |line 21, col 38 to line 21, col 42 of module junction_chains: 1
    2202:0 End of statistics.
    2206:0 Progress(-1) at <date>: 30 states generated, 12 distinct states found, -1 states left on queue.
    2204:0 30 states generated, 12 distinct states found.
---*)
