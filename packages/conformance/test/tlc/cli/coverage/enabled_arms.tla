(*---
description: -coverage counts the arms of a disjunction in an action, under ENABLED and in a fairness condition.
ref: tlc2/tool/impl/Tool.java#enabled
outcome: success
config: |
  SPECIFICATION Spec
  INVARIANT CanMove
args:
  - -coverage
  - "9999"
---*)
---- MODULE enabled_arms ----
EXTENDS Naturals
VARIABLES x, y
Up == x < 2 /\ x' = x + 1 /\ UNCHANGED y
Down == \/ x > 0 /\ x' = x - 1 /\ y' = y
        \/ x = 0 /\ x' \in {1, 2} /\ y' = 1 - y
Init == x = 0 /\ y = 0
Next == Up \/ Down
Spec == Init /\ [][Next]_<<x, y>> /\ WF_<<x, y>>(Down)
CanMove == ENABLED (Up \/ Down) /\ ENABLED Down
====

(*--- recorded
all:
  exit: 0
  transcript: |-
    2190:0 Finished computing initial states: 1 distinct state generated at <date>.
    2193:0 Model checking completed. No error has been found.
      Estimates of the probability that TLC did not check all reachable states
      because two distinct states had the same fingerprint:
      calculated (optimistic):  val = 2.3E-18
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <x line 14, col 11 to line 14, col 11 of module enabled_arms>: 3
    2779:0 <y line 14, col 14 to line 14, col 14 of module enabled_arms>: 2
    2773:0 <Init line 18, col 1 to line 18, col 4 of module enabled_arms>: 1:1
    2221:0   line 18, col 9 to line 18, col 22 of module enabled_arms: 1
    2772:0 <Up line 15, col 1 to line 15, col 2 of module enabled_arms>: 2:4
    2221:0   line 15, col 7 to line 15, col 11 of module enabled_arms: 4
    2221:0   |line 15, col 7 to line 15, col 7 of module enabled_arms: 6
    2221:0   line 15, col 16 to line 15, col 25 of module enabled_arms: 4
    2221:0   line 15, col 30 to line 15, col 40 of module enabled_arms: 4
    2772:0 <Down line 16, col 1 to line 16, col 4 of module enabled_arms (16 12 16 40)>: 1:4
    2221:0   line 16, col 12 to line 16, col 16 of module enabled_arms: 4
    2221:0   |line 16, col 12 to line 16, col 12 of module enabled_arms: 6
    2221:0   line 16, col 21 to line 16, col 30 of module enabled_arms: 4
    2221:0   line 16, col 35 to line 16, col 40 of module enabled_arms: 4
    2772:0 <Down line 16, col 1 to line 16, col 4 of module enabled_arms (17 12 17 47)>: 2:4
    2221:0   line 17, col 12 to line 17, col 16 of module enabled_arms: 8
    2221:0   |line 17, col 12 to line 17, col 12 of module enabled_arms: 6
    2221:0   line 17, col 21 to line 17, col 33 of module enabled_arms: 4
    2775:0   |line 17, col 28 to line 17, col 33 of module enabled_arms: 2:6
    2221:0   line 17, col 38 to line 17, col 47 of module enabled_arms: 4
    2774:0 <CanMove line 21, col 1 to line 21, col 7 of module enabled_arms>
    2221:0   line 21, col 12 to line 21, col 47 of module enabled_arms: 6
    2221:0   |line 21, col 12 to line 21, col 31 of module enabled_arms: 6
    2221:0   ||line 15, col 7 to line 15, col 11 of module enabled_arms: 6
    2221:0   ||line 15, col 16 to line 15, col 25 of module enabled_arms: 0
    2221:0   |||line 15, col 21 to line 15, col 25 of module enabled_arms: 4
    2221:0   ||line 15, col 30 to line 15, col 40 of module enabled_arms: 4
    2221:0   ||line 16, col 12 to line 16, col 16 of module enabled_arms: 2
    2221:0   ||line 16, col 21 to line 16, col 30 of module enabled_arms: 0
    2221:0   |||line 16, col 26 to line 16, col 30 of module enabled_arms: 2
    2221:0   ||line 16, col 35 to line 16, col 40 of module enabled_arms: 0
    2221:0   |||line 16, col 40 to line 16, col 40 of module enabled_arms: 2
    2221:0   ||line 17, col 21 to line 17, col 33 of module enabled_arms: 0
    2221:0   ||line 17, col 38 to line 17, col 47 of module enabled_arms: 0
    2221:0   |line 21, col 36 to line 21, col 47 of module enabled_arms: 6
    2221:0   ||line 16, col 12 to line 16, col 16 of module enabled_arms: 6
    2221:0   ||line 16, col 21 to line 16, col 30 of module enabled_arms: 0
    2221:0   |||line 16, col 26 to line 16, col 30 of module enabled_arms: 4
    2221:0   ||line 16, col 35 to line 16, col 40 of module enabled_arms: 0
    2221:0   |||line 16, col 40 to line 16, col 40 of module enabled_arms: 4
    2221:0   ||line 17, col 12 to line 17, col 16 of module enabled_arms: 2
    2221:0   ||line 17, col 21 to line 17, col 33 of module enabled_arms: 0
    2775:0   |||line 17, col 28 to line 17, col 33 of module enabled_arms: 2:2
    2221:0   ||line 17, col 38 to line 17, col 47 of module enabled_arms: 0
    2221:0   |||line 17, col 43 to line 17, col 47 of module enabled_arms: 2
    2202:0 End of statistics.
    2199:0 13 states generated, 6 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 3.
    2268:0 The average outdegree of the complete state graph is 1 (minimum is 0, the maximum 3 and the 95th percentile is 3).
---*)
