(*---
description: -coverage charges nothing for the copy that PrintT makes of a constant function, as the copy has no cost model.
ref: tlc2/value/impl/FcnLambdaValue.java#deepCopy
outcome: success
config: |
  INIT Init
  NEXT Next
  CONSTANT Edges <- Loops
args:
  - -coverage
  - "9999"
---*)
---- MODULE printed_function ----
EXTENDS Naturals, TLC
CONSTANT Edges
VARIABLE x
Loops == [edge \in {1, 2} \X {1, 2} |-> edge[1] = edge[2]]
Init == PrintT(Edges) /\ x = 1
Next == x' \in {node \in {1, 2} : Edges[x, node]}
====

(*--- recorded
all:
  exit: 0
  transcript: |-
    | (<<1, 1>> :> TRUE @@ <<1, 2>> :> FALSE @@ <<2, 1>> :> FALSE @@ <<2, 2>> :> TRUE)
    2190:0 Finished computing initial states: 1 distinct state generated at <date>.
    2193:0 Model checking completed. No error has been found.
      Estimates of the probability that TLC did not check all reachable states
      because two distinct states had the same fingerprint:
      calculated (optimistic):  val = 5.4E-20
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <x line 16, col 10 to line 16, col 10 of module printed_function>: 0
    2773:0 <Init line 18, col 1 to line 18, col 4 of module printed_function>: 1:1
    2221:0   line 18, col 16 to line 18, col 20 of module printed_function: 1
    2221:0   |line 17, col 10 to line 17, col 58 of module printed_function: 1
    2775:0   ||line 17, col 20 to line 17, col 35 of module printed_function: 1:8
    2775:0   |||line 17, col 20 to line 17, col 25 of module printed_function: 1:3
    2775:0   |||line 17, col 30 to line 17, col 35 of module printed_function: 1:7
    2221:0   line 18, col 26 to line 18, col 30 of module printed_function: 1
    2772:0 <Next line 19, col 1 to line 19, col 4 of module printed_function>: 0:1
    2221:0   line 19, col 9 to line 19, col 49 of module printed_function: 1
    2775:0   |line 19, col 16 to line 19, col 49 of module printed_function: 1:2
    2221:0   ||line 19, col 35 to line 19, col 48 of module printed_function: 2
    2775:0   ||line 19, col 26 to line 19, col 31 of module printed_function: 1:3
    2202:0 End of statistics.
    2199:0 2 states generated, 1 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 1.
    2268:0 The average outdegree of the complete state graph is 0 (minimum is 0, the maximum 0 and the 95th percentile is 0).
---*)
