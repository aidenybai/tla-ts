(*---
description: Ported from TLC's Github649CoverageTest.
source: tlatools/org.lamport.tlatools/test/tlc2/tool/coverage/Github649CoverageTest.java
outcome: success
config: |
  INIT Init
  NEXT Next
  INVARIANT TypeOK
  CONSTRAINT Constraint
args:
  - -coverage
  - "9999"
  - -deadlock
---*)
---- MODULE Github649 ----
EXTENDS Naturals

VARIABLE clock

RECURSIVE Check(_,_)
Check(c,n) == IF n = 0 THEN c \in BOOLEAN ELSE Check(c, n - 1)

TypeOK == Check(clock,1)

RECURSIVE Flip(_,_,_)
Flip(v, b, n) == IF n = 0 THEN v = ~b ELSE Flip(v, b, n - 1)

Init == Flip(clock, FALSE, 1)  \* The expression Flip(..) does *not* appear in the coverage result. Some of its parameters are covered (invoked),
                               \* but the Flip(..) itself gets skipped over by TLC.  It correctly does not get marked as uncovered.
Next == clock' = ~clock

Constraint ==
    Flip(clock, ~clock, 2)
====

(*--- recorded
all:
  exit: 0
  transcript: |-
    2190:0 Finished computing initial states: 1 distinct state generated at <date>.
    2193:0 Model checking completed. No error has been found.
      Estimates of the probability that TLC did not check all reachable states
      because two distinct states had the same fingerprint:
      calculated (optimistic):  val = 1.1E-19
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <clock line 18, col 10 to line 18, col 14 of module Github649>: 1
    2773:0 <Init line 28, col 1 to line 28, col 4 of module Github649>: 1:1
    2221:0   line 26, col 21 to line 26, col 25 of module Github649: 2
    2221:0   line 26, col 32 to line 26, col 37 of module Github649: 1
    2221:0   line 26, col 44 to line 26, col 60 of module Github649: 1
    2221:0   line 28, col 21 to line 28, col 25 of module Github649: 1
    2772:0 <Next line 30, col 1 to line 30, col 4 of module Github649>: 1:2
    2221:0   line 30, col 9 to line 30, col 23 of module Github649: 2
    2774:0 <TypeOK line 23, col 1 to line 23, col 6 of module Github649>
    2221:0   line 23, col 11 to line 23, col 24 of module Github649: 2
    2221:0   |line 21, col 15 to line 21, col 62 of module Github649: 4
    2221:0   ||line 21, col 18 to line 21, col 22 of module Github649: 4
    2221:0   ||line 21, col 29 to line 21, col 41 of module Github649: 2
    2221:0   ||line 21, col 48 to line 21, col 62 of module Github649: 2
    2221:0   |line 23, col 17 to line 23, col 21 of module Github649: 2
    2778:0 <Constraint line 32, col 1 to line 32, col 10 of module Github649>: 3:3
    2221:0   line 33, col 5 to line 33, col 26 of module Github649: 3
    2221:0   |line 26, col 18 to line 26, col 60 of module Github649: 9
    2221:0   ||line 26, col 21 to line 26, col 25 of module Github649: 9
    2221:0   ||line 26, col 32 to line 26, col 37 of module Github649: 3
    2221:0   ||line 26, col 44 to line 26, col 60 of module Github649: 6
    2221:0   |line 33, col 10 to line 33, col 14 of module Github649: 3
    2221:0   |line 33, col 17 to line 33, col 22 of module Github649: 3
    2202:0 End of statistics.
    2199:0 3 states generated, 2 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 2.
    2268:0 The average outdegree of the complete state graph is 1 (minimum is 0, the maximum 1 and the 95th percentile is 1).
---*)
