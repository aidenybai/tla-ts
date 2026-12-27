(*---
description: -coverage prints the counts up to an evaluation error in the next-state action.
ref: tlc2/tool/ModelChecker.java#modelCheck
outcome: evaluation-failure
config: |
  INIT Init
  NEXT Next
  INVARIANT Inv
args:
  - -coverage
  - "9999"
---*)
---- MODULE evaluation_error ----
EXTENDS Naturals
VARIABLE x
Init == x = [i \in {1, 2} |-> i]
Grow == x[1] < 3 /\ x' = [x EXCEPT ![1] = @ + 1]
Fail == x[1] = 3 /\ x' = [x EXCEPT ![2] = x[4]]
Next == Grow \/ Fail
Inv == \A i \in DOMAIN x : x[i] \in 1..3
====

(*--- recorded
all:
  exit: 75
  transcript: |-
    2190:0 Finished computing initial states: 1 distinct state generated at <date>.
    1000:1 TLC threw an unexpected exception.
    This was probably caused by an error in the spec or model.
    See the User Output or TLC Console for clues to what happened.
    The exception was a java.lang.RuntimeException
    : Attempted to apply function:
    <<3, 2>>
    to argument 4, which is not in the domain of the function.
    2121:1 The behavior up to this point is:
    2217:4 1: <Initial predicate>
    x = <<1, 2>>
    2217:4 2: <Grow line 17, col 9 to line 17, col 48 of module evaluation_error>
    x = <<2, 2>>
    2217:4 3: <Grow line 17, col 9 to line 17, col 48 of module evaluation_error>
    x = <<3, 2>>
    2103:1 The error occurred when TLC was evaluating the nested
    expressions at the following positions:
    0. Line 18, column 9 to line 18, column 47 in evaluation_error
    1. Line 18, column 9 to line 18, column 16 in evaluation_error
    2. Line 18, column 21 to line 18, column 47 in evaluation_error
    3. Line 18, column 26 to line 18, column 47 in evaluation_error
    4. Line 18, column 43 to line 18, column 46 in evaluation_error
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <x line 15, col 10 to line 15, col 10 of module evaluation_error>: 2
    2773:0 <Init line 16, col 1 to line 16, col 4 of module evaluation_error>: 3:3
    2221:0   line 16, col 9 to line 16, col 32 of module evaluation_error: 3
    2775:0   |line 16, col 13 to line 16, col 32 of module evaluation_error: 3:6
    2221:0   ||line 16, col 31 to line 16, col 31 of module evaluation_error: 6
    2775:0   ||line 16, col 20 to line 16, col 25 of module evaluation_error: 3:9
    2772:0 <Grow line 17, col 1 to line 17, col 4 of module evaluation_error>: 2:6
    2221:0   line 17, col 9 to line 17, col 16 of module evaluation_error: 6
    2221:0   |line 17, col 9 to line 17, col 12 of module evaluation_error: 8
    2221:0   line 17, col 21 to line 17, col 48 of module evaluation_error: 6
    2772:0 <Fail line 18, col 1 to line 18, col 4 of module evaluation_error>: 0:0
    2221:0   line 18, col 9 to line 18, col 16 of module evaluation_error: 4
    2221:0   line 18, col 21 to line 18, col 47 of module evaluation_error: 0
    2221:0   |line 18, col 26 to line 18, col 47 of module evaluation_error: 2
    2774:0 <Inv line 20, col 1 to line 20, col 3 of module evaluation_error>
    2221:0   line 20, col 8 to line 20, col 40 of module evaluation_error: 3
    2221:0   |line 20, col 28 to line 20, col 40 of module evaluation_error: 6
    2221:0   |line 20, col 17 to line 20, col 24 of module evaluation_error: 3
    2202:0 End of statistics.
    2199:0 3 states generated, 3 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 3.
---*)
