(*---
description: -coverage charges a substituted function once when an instance's action applies it in a guard and then updates it with EXCEPT.
ref: tlc2/value/impl/FcnLambdaValue.java#takeExcept
outcome: success
config: |
  SPECIFICATION Spec
  PROPERTY Refines
  CHECK_DEADLOCK FALSE
args:
  - -coverage
  - "9999"
---*)
---- MODULE substituted_function_except ----
EXTENDS Naturals
VARIABLE x
---- MODULE Phases ----
VARIABLE phase
Start == phase = [p \in {1, 2} |-> "idle"]
Move == \E p \in {1, 2} : phase[p] = "idle" /\ phase' = [phase EXCEPT ![p] = "done"]
====
Name(value) == IF value = 0 THEN "idle" ELSE "done"
Low == INSTANCE Phases WITH phase <- [p \in {1, 2} |-> Name(x[p])]
Init == x = [p \in {1, 2} |-> 0]
Next == \E p \in {1, 2} : x[p] = 0 /\ x' = [x EXCEPT ![p] = 1]
Spec == Init /\ [][Next]_x
Refines == Low!Start /\ [][Low!Move]_x
====

(*--- recorded
all:
  exit: 0
  transcript: |-
    2190:0 Finished computing initial states: 1 distinct state generated at <date>.
    2193:0 Model checking completed. No error has been found.
      Estimates of the probability that TLC did not check all reachable states
      because two distinct states had the same fingerprint:
      calculated (optimistic):  val = 2.2E-19
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <x line 15, col 10 to line 15, col 10 of module substituted_function_except>: 3
    2773:0 <Init line 23, col 1 to line 23, col 4 of module substituted_function_except>: 1:1
    2221:0   line 23, col 9 to line 23, col 32 of module substituted_function_except: 1
    2775:0   |line 23, col 13 to line 23, col 32 of module substituted_function_except: 1:2
    2775:0   ||line 23, col 20 to line 23, col 25 of module substituted_function_except: 1:3
    2772:0 <Next line 24, col 1 to line 24, col 4 of module substituted_function_except (24 27 24 62)>: 3:4
    2221:0   line 24, col 27 to line 24, col 34 of module substituted_function_except: 12
    2221:0   |line 24, col 27 to line 24, col 30 of module substituted_function_except: 8
    2221:0   line 24, col 39 to line 24, col 62 of module substituted_function_except: 4
    2774:0 <Action line 22, col 1 to line 22, col 66 of module substituted_function_except>
    2775:0   line 22, col 38 to line 22, col 66 of module substituted_function_except: 1:2
    2221:0   |line 22, col 56 to line 22, col 65 of module substituted_function_except: 2
    2775:0   |line 22, col 45 to line 22, col 50 of module substituted_function_except: 1:3
    2221:0   line 18, col 10 to line 18, col 42 of module substituted_function_except: 1
    2221:0   |line 18, col 10 to line 18, col 14 of module substituted_function_except: 1
    2775:0   |line 18, col 18 to line 18, col 42 of module substituted_function_except: 1:2
    2775:0   ||line 18, col 25 to line 18, col 30 of module substituted_function_except: 1:3
    2774:0 <Action line 26, col 27 to line 26, col 38 of module substituted_function_except>
    2221:0   line 26, col 27 to line 26, col 38 of module substituted_function_except: 4
    2221:0   |line 26, col 28 to line 26, col 35 of module substituted_function_except: 4
    2775:0   ||line 22, col 38 to line 22, col 66 of module substituted_function_except: 9:10
    2221:0   |||line 22, col 56 to line 22, col 65 of module substituted_function_except: 21
    2775:0   |||line 22, col 45 to line 22, col 50 of module substituted_function_except: 9:30
    2221:0   ||line 19, col 9 to line 19, col 84 of module substituted_function_except: 4
    2221:0   |||line 19, col 27 to line 19, col 84 of module substituted_function_except: 6
    2221:0   ||||line 19, col 27 to line 19, col 43 of module substituted_function_except: 6
    2221:0   ||||line 19, col 48 to line 19, col 84 of module substituted_function_except: 5
    2775:0   |||line 19, col 18 to line 19, col 23 of module substituted_function_except: 4:10
    2202:0 End of statistics.
    2199:0 5 states generated, 4 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 3.
    2268:0 The average outdegree of the complete state graph is 1 (minimum is 0, the maximum 2 and the 95th percentile is 2).
---*)
