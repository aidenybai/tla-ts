(*---
description: -coverage counts the successors that TLC generates again to report one that assigns no value to a variable.
ref: tlc2/tool/ModelChecker.java#doNextFailed
outcome: evaluation-failure
config: |
  INIT Init
  NEXT Next
args:
  - -coverage
  - "9999"
---*)
---- MODULE incomplete_successor ----
EXTENDS Naturals
VARIABLES x, y
Init == x = 0 /\ y = 0
Step == x' \in {x, x + 1} /\ y' = 1 - y
Forget == x = 2 /\ x' \in {0, 1}
Next == Step \/ Forget
====

(*--- recorded
all:
  exit: 75
  transcript: |-
    2190:0 Finished computing initial states: 1 distinct state generated at <date>.
    2109:1 Successor state is not completely specified by action Forget of the next-state relation. The following variable is not defined: y.
    2121:1 The behavior up to this point is:
    2217:4 1: <Initial predicate>
    /\ x = 0
    /\ y = 0
    2217:4 2: <Step line 16, col 9 to line 16, col 39 of module incomplete_successor>
    /\ x = 1
    /\ y = 1
    2217:4 3: <Step line 16, col 9 to line 16, col 39 of module incomplete_successor>
    /\ x = 2
    /\ y = 0
    2217:4 4: <Forget line 17, col 11 to line 17, col 32 of module incomplete_successor>
    /\ x = 0
    /\ y = null
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <x line 14, col 11 to line 14, col 11 of module incomplete_successor>: 4
    2779:0 <y line 14, col 14 to line 14, col 14 of module incomplete_successor>: 2
    2773:0 <Init line 15, col 1 to line 15, col 4 of module incomplete_successor>: 2:2
    2221:0   line 15, col 9 to line 15, col 22 of module incomplete_successor: 2
    2772:0 <Step line 16, col 1 to line 16, col 4 of module incomplete_successor>: 6:16
    2221:0   line 16, col 9 to line 16, col 25 of module incomplete_successor: 16
    2775:0   |line 16, col 16 to line 16, col 25 of module incomplete_successor: 8:24
    2221:0   ||line 16, col 17 to line 16, col 17 of module incomplete_successor: 8
    2221:0   ||line 16, col 20 to line 16, col 24 of module incomplete_successor: 8
    2221:0   line 16, col 30 to line 16, col 39 of module incomplete_successor: 16
    2772:0 <Forget line 17, col 1 to line 17, col 6 of module incomplete_successor>: 0:3
    2221:0   line 17, col 11 to line 17, col 15 of module incomplete_successor: 7
    2221:0   |line 17, col 11 to line 17, col 11 of module incomplete_successor: 6
    2221:0   line 17, col 20 to line 17, col 32 of module incomplete_successor: 2
    2775:0   |line 17, col 27 to line 17, col 32 of module incomplete_successor: 2:4
    2202:0 End of statistics.
    2199:0 12 states generated, 7 distinct states found, 2 states left on queue.
    2194:0 The depth of the complete state graph search is 4.
---*)
