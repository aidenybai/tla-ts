(*---
description: -coverage adds the counts of the arms of a CASE under ENABLED to the CASE itself.
ref: tlc2/tool/impl/Tool.java#enabled
outcome: success
config: |
  SPECIFICATION Spec
  INVARIANT CanMove
args:
  - -coverage
  - "9999"
correct:
  all:
    exit: 0
    transcript: |-
      2190:0 Finished computing initial states: 1 distinct state generated at <date>.
      2193:0 Model checking completed. No error has been found.
        Estimates of the probability that TLC did not check all reachable states
        because two distinct states had the same fingerprint:
        calculated (optimistic):  val = 2.3E-18
      2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
      2779:0 <x line 62, col 11 to line 62, col 11 of module case_under_enabled>: 3
      2779:0 <y line 62, col 14 to line 62, col 14 of module case_under_enabled>: 2
      2773:0 <Init line 66, col 1 to line 66, col 4 of module case_under_enabled>: 1:1
      2221:0   line 66, col 9 to line 66, col 22 of module case_under_enabled: 1
      2772:0 <Up line 63, col 1 to line 63, col 2 of module case_under_enabled>: 2:4
      2221:0   line 63, col 7 to line 63, col 11 of module case_under_enabled: 4
      2221:0   |line 63, col 7 to line 63, col 7 of module case_under_enabled: 6
      2221:0   line 63, col 16 to line 63, col 25 of module case_under_enabled: 4
      2221:0   line 63, col 30 to line 63, col 40 of module case_under_enabled: 4
      2772:0 <Down line 64, col 1 to line 64, col 4 of module case_under_enabled>: 3:8
      2221:0   line 64, col 14 to line 64, col 18 of module case_under_enabled: 6
      2221:0   line 64, col 23 to line 64, col 42 of module case_under_enabled: 4
      2221:0   line 65, col 14 to line 65, col 18 of module case_under_enabled: 2
      2221:0   line 65, col 23 to line 65, col 35 of module case_under_enabled: 4
      2775:0   |line 65, col 30 to line 65, col 35 of module case_under_enabled: 2:6
      2221:0   line 65, col 40 to line 65, col 49 of module case_under_enabled: 4
      2774:0 <CanMove line 69, col 1 to line 69, col 7 of module case_under_enabled>
      2221:0   line 69, col 12 to line 69, col 47 of module case_under_enabled: 6
      2221:0   |line 69, col 12 to line 69, col 31 of module case_under_enabled: 6
      2221:0   ||line 63, col 7 to line 63, col 11 of module case_under_enabled: 6
      2221:0   ||line 63, col 16 to line 63, col 25 of module case_under_enabled: 0
      2221:0   |||line 63, col 21 to line 63, col 25 of module case_under_enabled: 4
      2221:0   ||line 63, col 30 to line 63, col 40 of module case_under_enabled: 4
      2221:0   ||line 64, col 9 to line 65, col 49 of module case_under_enabled: 10
      2221:0   |||line 64, col 23 to line 64, col 32 of module case_under_enabled: 0
      2221:0   |||line 64, col 37 to line 64, col 42 of module case_under_enabled: 0
      2221:0   |||line 65, col 23 to line 65, col 35 of module case_under_enabled: 0
      2221:0   |||line 65, col 40 to line 65, col 49 of module case_under_enabled: 0
      2221:0   |line 69, col 36 to line 69, col 47 of module case_under_enabled: 6
      2775:0   ||line 64, col 9 to line 65, col 49 of module case_under_enabled: 34:2
      2221:0   |||line 64, col 23 to line 64, col 32 of module case_under_enabled: 0
      2221:0   |||line 64, col 37 to line 64, col 42 of module case_under_enabled: 0
      2221:0   |||line 65, col 23 to line 65, col 35 of module case_under_enabled: 0
      2221:0   |||line 65, col 40 to line 65, col 49 of module case_under_enabled: 0
      2202:0 End of statistics.
      2199:0 13 states generated, 6 distinct states found, 0 states left on queue.
      2194:0 The depth of the complete state graph search is 3.
      2268:0 The average outdegree of the complete state graph is 1 (minimum is 0, the maximum 3 and the 95th percentile is 3).
---*)
---- MODULE case_under_enabled ----
EXTENDS Naturals
VARIABLES x, y
Up == x < 2 /\ x' = x + 1 /\ UNCHANGED y
Down == CASE x > 0 -> x' = x - 1 /\ y' = y
          [] x = 0 -> x' \in {1, 2} /\ y' = 1 - y
Init == x = 0 /\ y = 0
Next == Up \/ Down
Spec == Init /\ [][Next]_<<x, y>> /\ WF_<<x, y>>(Down)
CanMove == ENABLED (Up \/ Down) /\ ENABLED Down
====

(*--- recorded
all:
  exit: 0
  transcript: |-
    2776:0 CostModel lookup failed for expression <line 64, col 14 to line 64, col 18 of module case_under_enabled>. Reporting costs into <line 64, col 9 to line 65, col 49 of module case_under_enabled> instead (Safety and Liveness checking is unaffected. Please report a bug.)
    2776:0 CostModel lookup failed for expression <line 64, col 14 to line 64, col 14 of module case_under_enabled>. Reporting costs into <line 64, col 9 to line 65, col 49 of module case_under_enabled> instead (Safety and Liveness checking is unaffected. Please report a bug.)
    2776:0 CostModel lookup failed for expression <line 65, col 14 to line 65, col 18 of module case_under_enabled>. Reporting costs into <line 64, col 9 to line 65, col 49 of module case_under_enabled> instead (Safety and Liveness checking is unaffected. Please report a bug.)
    2776:0 CostModel lookup failed for expression <line 65, col 14 to line 65, col 14 of module case_under_enabled>. Reporting costs into <line 64, col 9 to line 65, col 49 of module case_under_enabled> instead (Safety and Liveness checking is unaffected. Please report a bug.)
    2776:0 CostModel lookup failed for expression <line 65, col 23 to line 65, col 49 of module case_under_enabled>. Reporting costs into <line 64, col 9 to line 65, col 49 of module case_under_enabled> instead (Safety and Liveness checking is unaffected. Please report a bug.)
    2776:0 CostModel lookup failed for expression <line 65, col 40 to line 65, col 49 of module case_under_enabled>. Reporting costs into <line 64, col 9 to line 65, col 49 of module case_under_enabled> instead (Safety and Liveness checking is unaffected. Please report a bug.)
    2776:0 CostModel lookup failed for expression <line 65, col 23 to line 65, col 35 of module case_under_enabled>. Reporting costs into <line 64, col 9 to line 65, col 49 of module case_under_enabled> instead (Safety and Liveness checking is unaffected. Please report a bug.)
    2776:0 CostModel lookup failed for expression <line 65, col 30 to line 65, col 35 of module case_under_enabled>. Reporting costs into <line 64, col 9 to line 65, col 49 of module case_under_enabled> instead (Safety and Liveness checking is unaffected. Please report a bug.)
    2776:0 CostModel lookup failed for expression <line 65, col 45 to line 65, col 49 of module case_under_enabled>. Reporting costs into <line 64, col 9 to line 65, col 49 of module case_under_enabled> instead (Safety and Liveness checking is unaffected. Please report a bug.)
    2776:0 CostModel lookup failed for expression <line 65, col 49 to line 65, col 49 of module case_under_enabled>. Reporting costs into <line 64, col 9 to line 65, col 49 of module case_under_enabled> instead (Safety and Liveness checking is unaffected. Please report a bug.)
    2190:0 Finished computing initial states: 1 distinct state generated at <date>.
    2776:0 CostModel lookup failed for expression <line 64, col 23 to line 64, col 42 of module case_under_enabled>. Reporting costs into <line 64, col 9 to line 65, col 49 of module case_under_enabled> instead (Safety and Liveness checking is unaffected. Please report a bug.)
    2776:0 CostModel lookup failed for expression <line 64, col 37 to line 64, col 42 of module case_under_enabled>. Reporting costs into <line 64, col 9 to line 65, col 49 of module case_under_enabled> instead (Safety and Liveness checking is unaffected. Please report a bug.)
    2776:0 CostModel lookup failed for expression <line 64, col 23 to line 64, col 32 of module case_under_enabled>. Reporting costs into <line 64, col 9 to line 65, col 49 of module case_under_enabled> instead (Safety and Liveness checking is unaffected. Please report a bug.)
    2776:0 CostModel lookup failed for expression <line 64, col 28 to line 64, col 32 of module case_under_enabled>. Reporting costs into <line 64, col 9 to line 65, col 49 of module case_under_enabled> instead (Safety and Liveness checking is unaffected. Please report a bug.)
    2776:0 CostModel lookup failed for expression <line 64, col 28 to line 64, col 28 of module case_under_enabled>. Reporting costs into <line 64, col 9 to line 65, col 49 of module case_under_enabled> instead (Safety and Liveness checking is unaffected. Please report a bug.)
    2776:0 CostModel lookup failed for expression <line 64, col 42 to line 64, col 42 of module case_under_enabled>. Reporting costs into <line 64, col 9 to line 65, col 49 of module case_under_enabled> instead (Safety and Liveness checking is unaffected. Please report a bug.)
    2776:0 CostModel lookup failed for expression <line 64, col 14 to line 64, col 18 of module case_under_enabled>. Reporting costs into <line 64, col 9 to line 65, col 49 of module case_under_enabled> instead (Safety and Liveness checking is unaffected. Please report a bug.)
    2776:0 CostModel lookup failed for expression <line 64, col 14 to line 64, col 14 of module case_under_enabled>. Reporting costs into <line 64, col 9 to line 65, col 49 of module case_under_enabled> instead (Safety and Liveness checking is unaffected. Please report a bug.)
    2776:0 CostModel lookup failed for expression <line 64, col 23 to line 64, col 42 of module case_under_enabled>. Reporting costs into <line 64, col 9 to line 65, col 49 of module case_under_enabled> instead (Safety and Liveness checking is unaffected. Please report a bug.)
    2776:0 CostModel lookup failed for expression <line 64, col 37 to line 64, col 42 of module case_under_enabled>. Reporting costs into <line 64, col 9 to line 65, col 49 of module case_under_enabled> instead (Safety and Liveness checking is unaffected. Please report a bug.)
    2776:0 CostModel lookup failed for expression <line 64, col 23 to line 64, col 32 of module case_under_enabled>. Reporting costs into <line 64, col 9 to line 65, col 49 of module case_under_enabled> instead (Safety and Liveness checking is unaffected. Please report a bug.)
    2776:0 CostModel lookup failed for expression <line 64, col 28 to line 64, col 32 of module case_under_enabled>. Reporting costs into <line 64, col 9 to line 65, col 49 of module case_under_enabled> instead (Safety and Liveness checking is unaffected. Please report a bug.)
    2776:0 CostModel lookup failed for expression <line 64, col 28 to line 64, col 28 of module case_under_enabled>. Reporting costs into <line 64, col 9 to line 65, col 49 of module case_under_enabled> instead (Safety and Liveness checking is unaffected. Please report a bug.)
    2776:0 CostModel lookup failed for expression <line 64, col 42 to line 64, col 42 of module case_under_enabled>. Reporting costs into <line 64, col 9 to line 65, col 49 of module case_under_enabled> instead (Safety and Liveness checking is unaffected. Please report a bug.)
    2193:0 Model checking completed. No error has been found.
      Estimates of the probability that TLC did not check all reachable states
      because two distinct states had the same fingerprint:
      calculated (optimistic):  val = 2.3E-18
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <x line 62, col 11 to line 62, col 11 of module case_under_enabled>: 3
    2779:0 <y line 62, col 14 to line 62, col 14 of module case_under_enabled>: 2
    2773:0 <Init line 66, col 1 to line 66, col 4 of module case_under_enabled>: 1:1
    2221:0   line 66, col 9 to line 66, col 22 of module case_under_enabled: 1
    2772:0 <Up line 63, col 1 to line 63, col 2 of module case_under_enabled>: 2:4
    2221:0   line 63, col 7 to line 63, col 11 of module case_under_enabled: 4
    2221:0   |line 63, col 7 to line 63, col 7 of module case_under_enabled: 6
    2221:0   line 63, col 16 to line 63, col 25 of module case_under_enabled: 4
    2221:0   line 63, col 30 to line 63, col 40 of module case_under_enabled: 4
    2772:0 <Down line 64, col 1 to line 64, col 4 of module case_under_enabled>: 3:8
    2221:0   line 64, col 14 to line 64, col 18 of module case_under_enabled: 6
    2221:0   line 64, col 23 to line 64, col 42 of module case_under_enabled: 4
    2221:0   line 65, col 14 to line 65, col 18 of module case_under_enabled: 2
    2221:0   line 65, col 23 to line 65, col 35 of module case_under_enabled: 4
    2775:0   |line 65, col 30 to line 65, col 35 of module case_under_enabled: 2:6
    2221:0   line 65, col 40 to line 65, col 49 of module case_under_enabled: 4
    2774:0 <CanMove line 69, col 1 to line 69, col 7 of module case_under_enabled>
    2221:0   line 69, col 12 to line 69, col 47 of module case_under_enabled: 6
    2221:0   |line 69, col 12 to line 69, col 31 of module case_under_enabled: 6
    2221:0   ||line 63, col 7 to line 63, col 11 of module case_under_enabled: 6
    2221:0   ||line 63, col 16 to line 63, col 25 of module case_under_enabled: 0
    2221:0   |||line 63, col 21 to line 63, col 25 of module case_under_enabled: 4
    2221:0   ||line 63, col 30 to line 63, col 40 of module case_under_enabled: 4
    2221:0   ||line 64, col 9 to line 65, col 49 of module case_under_enabled: 10
    2221:0   |||line 64, col 23 to line 64, col 32 of module case_under_enabled: 0
    2221:0   |||line 64, col 37 to line 64, col 42 of module case_under_enabled: 0
    2221:0   |||line 65, col 23 to line 65, col 35 of module case_under_enabled: 0
    2221:0   |||line 65, col 40 to line 65, col 49 of module case_under_enabled: 0
    2221:0   |line 69, col 36 to line 69, col 47 of module case_under_enabled: 6
    2775:0   ||line 64, col 9 to line 65, col 49 of module case_under_enabled: 34:2
    2221:0   |||line 64, col 23 to line 64, col 32 of module case_under_enabled: 0
    2221:0   |||line 64, col 37 to line 64, col 42 of module case_under_enabled: 0
    2221:0   |||line 65, col 23 to line 65, col 35 of module case_under_enabled: 0
    2221:0   |||line 65, col 40 to line 65, col 49 of module case_under_enabled: 0
    2202:0 End of statistics.
    2199:0 13 states generated, 6 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 3.
    2268:0 The average outdegree of the complete state graph is 1 (minimum is 0, the maximum 3 and the 95th percentile is 3).
---*)
