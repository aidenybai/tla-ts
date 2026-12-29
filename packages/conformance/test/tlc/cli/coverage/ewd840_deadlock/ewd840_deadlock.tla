(*---
description: -coverage counts EWD840 up to a deadlock, with a CONSTRAINT, an ACTION_CONSTRAINT, ENABLED and LAMBDA.
source: tlatools/org.lamport.tlatools/test-model/EWD840/MC02.tla
outcome: deadlock
config: |
  CONSTANT
  N <- const_143073460396411000
  SPECIFICATION
  spec_143073460397412000
  CONSTRAINT
  StateConstraint
  ACTION_CONSTRAINT
  ActionConstraint
  PROPERTIES
  Liveness
  INVARIANT
  Inv
  Stop
  ALIAS
  Alias
args:
  - -coverage
  - "9999"
includes:
  - MC02.tla
  - EWD840.tla
---*)
---- MODULE ewd840_deadlock ----
EXTENDS MC02
====

(*--- recorded
all:
  exit: 11
  transcript: |-
    2212:0 Implied-temporal checking--satisfiability problem has 1 branches.
    2269:0 Computed 2 initial states...
    2269:0 Computed 4 initial states...
    2269:0 Computed 8 initial states...
    2190:0 Finished computing initial states: 16 distinct states generated at <date>.
    2114:1 Deadlock reached.
    2121:1 The behavior up to this point is:
    2217:4 1: <Initial predicate>
    /\ active = (0 :> FALSE @@ 1 :> FALSE)
    /\ color = (0 :> "white" @@ 1 :> "white")
    /\ tpos = 0
    /\ tcolor = 0
    /\ enbld = TRUE
    2217:4 2: <InitiateProbe line 26, col 3 to line 31, col 25 of module EWD840>
    /\ active = (0 :> FALSE @@ 1 :> FALSE)
    /\ color = (0 :> "white" @@ 1 :> "white")
    /\ tpos = 1
    /\ tcolor = 1
    /\ enbld = FALSE
    2217:4 3: <PassToken(1) line 34, col 3 to line 41, col 25 of module EWD840>
    /\ active = (0 :> FALSE @@ 1 :> FALSE)
    /\ color = (0 :> "white" @@ 1 :> "white")
    /\ tpos = 0
    /\ tcolor = 0
    /\ enbld = FALSE
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <tpos line 7, col 26 to line 7, col 29 of module EWD840>: 2
    2779:0 <active line 7, col 11 to line 7, col 16 of module EWD840>: 4
    2779:0 <tcolor line 7, col 32 to line 7, col 37 of module EWD840>: 1
    2779:0 <color line 7, col 19 to line 7, col 23 of module EWD840>: 4
    2773:0 <Init line 19, col 1 to line 19, col 4 of module EWD840>: 48:48
    2775:0   line 20, col 17 to line 20, col 34 of module EWD840: 3:24
    2221:0   |line 20, col 18 to line 20, col 22 of module EWD840: 3
    2221:0   |line 20, col 27 to line 20, col 33 of module EWD840: 3
    2775:0   line 21, col 16 to line 21, col 31 of module EWD840: 12:96
    2221:0   |line 21, col 17 to line 21, col 21 of module EWD840: 12
    2221:0   |line 21, col 26 to line 21, col 30 of module EWD840: 12
    2221:0   line 23, col 6 to line 23, col 21 of module EWD840: 48
    2773:0 <Action line 8, col 13 to line 8, col 24 of module MC02>: 0:0
    2221:0   line 8, col 13 to line 8, col 24 of module MC02: 48
    2221:0   |line 26, col 6 to line 26, col 13 of module EWD840: 48
    2221:0   |line 27, col 6 to line 27, col 43 of module EWD840: 48
    2221:0   |line 28, col 6 to line 28, col 16 of module EWD840: 0
    2221:0   ||line 28, col 14 to line 28, col 16 of module EWD840: 48
    2221:0   |line 29, col 6 to line 29, col 22 of module EWD840: 0
    2221:0   |line 30, col 6 to line 30, col 43 of module EWD840: 0
    2221:0   ||line 30, col 15 to line 30, col 43 of module EWD840: 48
    2221:0   |line 31, col 6 to line 31, col 25 of module EWD840: 48
    2221:0   |line 38, col 6 to line 38, col 16 of module EWD840: 0
    2221:0   |line 39, col 6 to line 39, col 61 of module EWD840: 0
    2221:0   |line 40, col 6 to line 40, col 43 of module EWD840: 0
    2221:0   |line 41, col 6 to line 41, col 25 of module EWD840: 0
    2221:0   |line 46, col 12 to line 46, col 48 of module EWD840: 0
    2221:0   |line 47, col 12 to line 47, col 68 of module EWD840: 0
    2221:0   |line 48, col 6 to line 48, col 31 of module EWD840: 0
    2221:0   |line 52, col 6 to line 52, col 43 of module EWD840: 0
    2221:0   |line 53, col 6 to line 53, col 38 of module EWD840: 0
    2773:0 <Action line 8, col 29 to line 8, col 111 of module MC02>: 0:0
    2221:0   line 8, col 29 to line 8, col 111 of module MC02: 48
    2221:0   |line 8, col 38 to line 8, col 110 of module MC02: 48
    2221:0   ||line 8, col 38 to line 8, col 99 of module MC02: 48
    2775:0   |||line 8, col 48 to line 8, col 71 of module MC02: 48:144
    2221:0   ||||line 8, col 66 to line 8, col 70 of module MC02: 144
    2221:0   ||||line 8, col 55 to line 8, col 60 of module MC02: 48
    2221:0   ||line 8, col 103 to line 8, col 110 of module MC02: 48
    2772:0 <InitiateProbe line 25, col 1 to line 25, col 13 of module EWD840>: 8:32
    2221:0   line 26, col 6 to line 26, col 13 of module EWD840: 55
    2221:0   |line 26, col 6 to line 26, col 9 of module EWD840: 33
    2221:0   line 27, col 6 to line 27, col 21 of module EWD840: 45
    2221:0   |line 27, col 6 to line 27, col 11 of module EWD840: 23
    2221:0   line 27, col 26 to line 27, col 43 of module EWD840: 33
    2221:0   |line 27, col 26 to line 27, col 33 of module EWD840: 23
    2221:0   line 28, col 6 to line 28, col 16 of module EWD840: 32
    2221:0   line 29, col 6 to line 29, col 22 of module EWD840: 32
    2221:0   line 30, col 6 to line 30, col 43 of module EWD840: 32
    2221:0   line 31, col 6 to line 31, col 25 of module EWD840: 32
    2772:0 <PassToken line 33, col 1 to line 33, col 12 of module EWD840>: 2:10
    2221:0   line 34, col 6 to line 34, col 13 of module EWD840: 39
    2221:0   |line 34, col 6 to line 34, col 9 of module EWD840: 31
    2221:0   |line 34, col 13 to line 34, col 13 of module EWD840: 31
    2221:0   line 35, col 6 to line 35, col 16 of module EWD840: 16
    2221:0   |line 35, col 8 to line 35, col 16 of module EWD840: 10
    2221:0   line 36, col 12 to line 36, col 29 of module EWD840: 14
    2221:0   |line 36, col 12 to line 36, col 19 of module EWD840: 10
    2221:0   line 37, col 12 to line 37, col 27 of module EWD840: 10
    2221:0   line 38, col 6 to line 38, col 16 of module EWD840: 10
    2221:0   line 39, col 6 to line 39, col 61 of module EWD840: 10
    2221:0   |line 39, col 16 to line 39, col 61 of module EWD840: 10
    2221:0   ||line 39, col 19 to line 39, col 36 of module EWD840: 10
    2221:0   ||line 39, col 56 to line 39, col 61 of module EWD840: 4
    2221:0   line 40, col 6 to line 40, col 43 of module EWD840: 10
    2221:0   line 41, col 6 to line 41, col 25 of module EWD840: 10
    2772:0 <SendMsg line 43, col 1 to line 43, col 10 of module EWD840>: 2:24
    2221:0   line 44, col 6 to line 44, col 14 of module EWD840: 24
    2221:0   |line 44, col 6 to line 44, col 11 of module EWD840: 58
    2221:0   |line 44, col 13 to line 44, col 13 of module EWD840: 58
    2221:0   line 45, col 6 to line 47, col 68 of module EWD840: 24
    2221:0   line 48, col 6 to line 48, col 31 of module EWD840: 24
    2772:0 <Deactivate line 50, col 1 to line 50, col 13 of module EWD840>: 0:24
    2221:0   line 51, col 6 to line 51, col 14 of module EWD840: 24
    2221:0   |line 51, col 6 to line 51, col 11 of module EWD840: 58
    2221:0   |line 51, col 13 to line 51, col 13 of module EWD840: 58
    2221:0   line 52, col 6 to line 52, col 43 of module EWD840: 24
    2221:0   line 53, col 6 to line 53, col 38 of module EWD840: 24
    2774:0 <Inv line 93, col 1 to line 93, col 3 of module EWD840>
    2221:0   line 94, col 3 to line 96, col 26 of module EWD840: 28
    2221:0   |line 94, col 11 to line 94, col 50 of module EWD840: 28
    2221:0   ||line 94, col 28 to line 94, col 50 of module EWD840: 56
    2221:0   |||line 94, col 28 to line 94, col 35 of module EWD840: 56
    2221:0   |||line 94, col 40 to line 94, col 50 of module EWD840: 18
    2221:0   ||line 94, col 20 to line 94, col 24 of module EWD840: 28
    2221:0   |line 95, col 11 to line 95, col 49 of module EWD840: 8
    2221:0   |line 96, col 11 to line 96, col 26 of module EWD840: 4
    2774:0 <Stop line 25, col 1 to line 25, col 4 of module MC02>
    2221:0   line 25, col 9 to line 25, col 31 of module MC02: 28
    2778:0 <ActionConstraint line 18, col 1 to line 18, col 16 of module MC02>: 86:86
    2221:0   line 19, col 16 to line 19, col 77 of module MC02: 86
    2775:0   |line 19, col 26 to line 19, col 49 of module MC02: 86:258
    2221:0   ||line 19, col 44 to line 19, col 48 of module MC02: 258
    2221:0   ||line 19, col 33 to line 19, col 38 of module MC02: 86
    2221:0   line 20, col 8 to line 21, col 25 of module MC02: 86
    2221:0   |line 20, col 11 to line 20, col 25 of module MC02: 86
    2221:0   |line 21, col 11 to line 21, col 25 of module MC02: 38
    2778:0 <StateConstraint line 10, col 1 to line 10, col 15 of module MC02>: 102:102
    2221:0   line 16, col 5 to line 16, col 77 of module MC02: 102
    2221:0   |line 16, col 5 to line 16, col 66 of module MC02: 102
    2775:0   ||line 16, col 15 to line 16, col 38 of module MC02: 102:306
    2221:0   |||line 16, col 33 to line 16, col 37 of module MC02: 306
    2221:0   |||line 16, col 22 to line 16, col 27 of module MC02: 102
    2221:0   |line 16, col 70 to line 16, col 77 of module MC02: 102
    2202:0 End of statistics.
    2199:0 96 states generated, 28 distinct states found, 3 states left on queue.
    2194:0 The depth of the complete state graph search is 3.
---*)
