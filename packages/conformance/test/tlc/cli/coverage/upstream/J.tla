(*---
description: Ported from TLC's JCoverageTest.
source: tlatools/org.lamport.tlatools/test/tlc2/tool/coverage/JCoverageTest.java
outcome: success
config: |
  SPECIFICATION
  Spec
args:
  - -coverage
  - "9999"
  - -deadlock
---*)
------------------------------ MODULE J ------------------------------

VARIABLES x, y

Init == /\ x \in {1,2,3,4,5}
        /\ y = [i \in {1,2,3,4,5} |-> 0]

Foo(rcds) ==
 CASE x = 1 -> [ rcds EXCEPT ![x] = 42 ]
   [] OTHER -> rcds

Next == /\ y' = Foo(y)
        /\ UNCHANGED x 

Spec == Init /\ [][Next]_<<x,y>>
============

(*--- recorded
all:
  exit: 0
  transcript: |-
    2269:0 Computed 2 initial states...
    2269:0 Computed 4 initial states...
    2190:0 Finished computing initial states: 5 distinct states generated at <date>.
    2193:0 Model checking completed. No error has been found.
      Estimates of the probability that TLC did not check all reachable states
      because two distinct states had the same fingerprint:
      calculated (optimistic):  val = 1.6E-18
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <x line 15, col 11 to line 15, col 11 of module J>: 1
    2779:0 <y line 15, col 14 to line 15, col 14 of module J>: 1
    2773:0 <Init line 17, col 1 to line 17, col 4 of module J>: 5:5
    2775:0   line 17, col 12 to line 17, col 28 of module J: 1:6
    2221:0   line 18, col 12 to line 18, col 40 of module J: 5
    2775:0   |line 18, col 16 to line 18, col 40 of module J: 5:25
    2775:0   ||line 18, col 23 to line 18, col 33 of module J: 5:30
    2772:0 <Next line 24, col 1 to line 24, col 4 of module J>: 1:6
    2221:0   line 24, col 12 to line 24, col 22 of module J: 6
    2221:0   |line 24, col 17 to line 24, col 22 of module J: 6
    2221:0   ||line 21, col 2 to line 22, col 19 of module J: 6
    2221:0   |||line 21, col 7 to line 21, col 11 of module J: 6
    2221:0   |||line 21, col 16 to line 21, col 40 of module J: 2
    2221:0   |||line 22, col 7 to line 22, col 19 of module J: 4
    2221:0   ||line 24, col 21 to line 24, col 21 of module J: 6
    2221:0   line 25, col 12 to line 25, col 22 of module J: 6
    2202:0 End of statistics.
    2199:0 11 states generated, 6 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 2.
    2268:0 The average outdegree of the complete state graph is 0 (minimum is 0, the maximum 1 and the 95th percentile is 1).
---*)
