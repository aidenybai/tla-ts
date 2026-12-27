(*---
description: -coverage counts the states of five random behaviors in a simulation.
ref: tlc2/tool/Simulator.java#simulate
outcome: success
config: |
  INIT Init
  NEXT Next
  CHECK_DEADLOCK FALSE
  INVARIANTS Both Either
args:
  - -coverage
  - "9999"
  - -simulate
  - num=5
  - -depth
  - "10"
includes:
  - junction_chains.tla
---*)
---- MODULE simulation ----
EXTENDS junction_chains
====

(*--- recorded
all:
  exit: 0
  transcript: |-
    2269:0 Computed 1 initial states...
    2190:0 Finished computing initial states: 1 distinct state generated at <date>.
    2209:0 Progress(5) at <date>: 49 states generated, -1 distinct states found, -1 states left on queue.
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <x line 16, col 11 to line 16, col 11 of module junction_chains>: 0
    2779:0 <y line 16, col 14 to line 16, col 14 of module junction_chains>: 0
    2773:0 <Init line 17, col 1 to line 17, col 4 of module junction_chains>: 1:1
    2221:0   line 17, col 9 to line 17, col 22 of module junction_chains: 1
    2772:0 <Next line 18, col 1 to line 18, col 4 of module junction_chains>: 48:48
    2221:0   line 18, col 9 to line 18, col 13 of module junction_chains: 29
    2221:0   |line 18, col 9 to line 18, col 9 of module junction_chains: 34
    2221:0   line 18, col 18 to line 18, col 22 of module junction_chains: 29
    2221:0   |line 18, col 18 to line 18, col 18 of module junction_chains: 34
    2221:0   line 18, col 27 to line 18, col 35 of module junction_chains: 29
    2221:0   |line 18, col 27 to line 18, col 31 of module junction_chains: 31
    2221:0   line 18, col 43 to line 18, col 62 of module junction_chains: 29
    2221:0   line 19, col 43 to line 19, col 47 of module junction_chains: 19
    2221:0   |line 19, col 43 to line 19, col 43 of module junction_chains: 29
    2221:0   line 19, col 52 to line 19, col 57 of module junction_chains: 19
    2221:0   line 19, col 62 to line 19, col 71 of module junction_chains: 19
    2774:0 <Both line 20, col 1 to line 20, col 4 of module junction_chains>
    2221:0   line 20, col 9 to line 20, col 43 of module junction_chains: 49
    2221:0   |line 20, col 11 to line 20, col 42 of module junction_chains: 49
    2221:0   ||line 20, col 11 to line 20, col 33 of module junction_chains: 49
    2221:0   |||line 20, col 11 to line 20, col 24 of module junction_chains: 49
    2221:0   ||||line 20, col 11 to line 20, col 15 of module junction_chains: 49
    2221:0   ||||line 20, col 20 to line 20, col 24 of module junction_chains: 43
    2221:0   |||line 20, col 29 to line 20, col 33 of module junction_chains: 32
    2221:0   ||line 20, col 38 to line 20, col 42 of module junction_chains: 10
    2774:0 <Either line 21, col 1 to line 21, col 6 of module junction_chains>
    2221:0   line 21, col 11 to line 21, col 42 of module junction_chains: 49
    2221:0   |line 21, col 11 to line 21, col 33 of module junction_chains: 49
    2221:0   ||line 21, col 11 to line 21, col 24 of module junction_chains: 49
    2221:0   |||line 21, col 11 to line 21, col 15 of module junction_chains: 49
    2221:0   |||line 21, col 20 to line 21, col 24 of module junction_chains: 43
    2221:0   ||line 21, col 29 to line 21, col 33 of module junction_chains: 32
    2221:0   |line 21, col 38 to line 21, col 42 of module junction_chains: 9
    2202:0 End of statistics.
    2209:0 Progress(5) at <date>: 49 states generated, -1 distinct states found, -1 states left on queue.
    2210:0 The number of states generated: 49
    Simulation using seed 4 and aril 0
---*)
