(*---
description: -coverage counts ViewMap, which has a VIEW, up to a violated invariant.
source: tlatools/org.lamport.tlatools/test-model/ViewMap.tla
outcome: safety-violation
config: |
  CONSTANTS
  c1 = c1
  c2 = c2
  CONSTANTS
  p1 = p1
  CONSTANT
  C = {c1, c2}
  CONSTANT
  P = {p1}
  CONSTANT
  K = 1
  VIEW
  view
  SPECIFICATION
  Spec
  INVARIANT
  Inv
  POSTCONDITION
  PostCondition
args:
  - -coverage
  - "9999"
includes:
  - ViewMap.tla
---*)
---- MODULE view_map ----
EXTENDS ViewMap
====

(*--- recorded
all:
  exit: 12
  transcript: |-
    2190:0 Finished computing initial states: 1 distinct state generated at <date>.
    2110:1 Invariant Inv is violated.
    2121:1 The behavior up to this point is:
    2217:4 1: <Initial predicate>
    /\ buffer = <<>>
    /\ waitset = {}
    /\ pc = (c1 :> "lbc" @@ c2 :> "lbc" @@ p1 :> "lbp")
    2217:4 2: <lbc(c1) line 73, col 14 to line 84, col 60 of module ViewMap>
    /\ buffer = <<>>
    /\ waitset = {c1}
    /\ pc = (c1 :> "lbc" @@ c2 :> "lbc" @@ p1 :> "lbp")
    2217:4 3: <lbc(c2) line 73, col 14 to line 84, col 60 of module ViewMap>
    /\ buffer = <<>>
    /\ waitset = {c1, c2}
    /\ pc = (c1 :> "lbc" @@ c2 :> "lbc" @@ p1 :> "lbp")
    2217:4 4: <lbp(p1) line 58, col 14 to line 69, col 60 of module ViewMap>
    /\ buffer = <<"d">>
    /\ waitset = {c2}
    /\ pc = (c1 :> "lbc" @@ c2 :> "lbc" @@ p1 :> "lbp")
    2217:4 5: <lbp(p1) line 58, col 14 to line 69, col 60 of module ViewMap>
    /\ buffer = <<"d">>
    /\ waitset = {c2, p1}
    /\ pc = (c1 :> "lbc" @@ c2 :> "lbc" @@ p1 :> "lbp")
    2217:4 6: <lbc(c1) line 73, col 14 to line 84, col 60 of module ViewMap>
    /\ buffer = <<>>
    /\ waitset = {p1}
    /\ pc = (c1 :> "lbc" @@ c2 :> "lbc" @@ p1 :> "lbp")
    2217:4 7: <lbc(c1) line 73, col 14 to line 84, col 60 of module ViewMap>
    /\ buffer = <<>>
    /\ waitset = {c1, p1}
    /\ pc = (c1 :> "lbc" @@ c2 :> "lbc" @@ p1 :> "lbp")
    2217:4 8: <lbc(c2) line 73, col 14 to line 84, col 60 of module ViewMap>
    /\ buffer = <<>>
    /\ waitset = {c1, c2, p1}
    /\ pc = (c1 :> "lbc" @@ c2 :> "lbc" @@ p1 :> "lbp")
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <buffer line 46, col 11 to line 46, col 16 of module ViewMap>: 2
    2779:0 <waitset line 46, col 19 to line 46, col 25 of module ViewMap>: 7
    2779:0 <pc line 46, col 28 to line 46, col 29 of module ViewMap>: 1
    2773:0 <Init line 52, col 1 to line 52, col 4 of module ViewMap>: 3:3
    2221:0   line 53, col 12 to line 53, col 24 of module ViewMap: 3
    2221:0   line 54, col 12 to line 54, col 23 of module ViewMap: 3
    2221:0   line 55, col 12 to line 56, col 63 of module ViewMap: 3
    2775:0   |line 55, col 17 to line 56, col 63 of module ViewMap: 3:9
    2221:0   ||line 55, col 39 to line 56, col 62 of module ViewMap: 9
    2221:0   |||line 55, col 44 to line 55, col 62 of module ViewMap: 9
    2221:0   |||line 56, col 44 to line 56, col 62 of module ViewMap: 6
    2221:0   ||line 55, col 27 to line 55, col 33 of module ViewMap: 3
    2772:0 <lbp line 58, col 1 to line 58, col 9 of module ViewMap>: 6:32
    2221:0   line 58, col 17 to line 58, col 32 of module ViewMap: 52
    2221:0   |line 58, col 17 to line 58, col 24 of module ViewMap: 26
    2221:0   line 59, col 20 to line 59, col 35 of module ViewMap: 26
    2221:0   line 60, col 28 to line 60, col 59 of module ViewMap: 10
    2221:0   |line 60, col 40 to line 60, col 58 of module ViewMap: 10
    2221:0   ||line 60, col 40 to line 60, col 46 of module ViewMap: 10
    2775:0   ||line 60, col 53 to line 60, col 58 of module ViewMap: 10:22
    2221:0   |||line 60, col 54 to line 60, col 57 of module ViewMap: 10
    2221:0   line 61, col 28 to line 61, col 60 of module ViewMap: 10
    2221:0   line 62, col 28 to line 62, col 43 of module ViewMap: 10
    2221:0   line 63, col 28 to line 63, col 56 of module ViewMap: 16
    2221:0   line 64, col 31 to line 64, col 42 of module ViewMap: 16
    2221:0   line 66, col 41 to line 66, col 64 of module ViewMap: 19
    2221:0   line 65, col 48 to line 65, col 54 of module ViewMap: 13
    2221:0   line 67, col 39 to line 67, col 42 of module ViewMap: 3
    2221:0   line 68, col 39 to line 68, col 55 of module ViewMap: 3
    2221:0   line 69, col 28 to line 69, col 60 of module ViewMap: 22
    2772:0 <lbc line 73, col 1 to line 73, col 9 of module ViewMap>: 7:44
    2221:0   line 73, col 17 to line 73, col 32 of module ViewMap: 75
    2221:0   |line 73, col 17 to line 73, col 24 of module ViewMap: 38
    2221:0   line 74, col 20 to line 74, col 34 of module ViewMap: 38
    2221:0   line 75, col 28 to line 75, col 59 of module ViewMap: 23
    2221:0   |line 75, col 40 to line 75, col 58 of module ViewMap: 24
    2221:0   ||line 75, col 40 to line 75, col 46 of module ViewMap: 24
    2775:0   ||line 75, col 53 to line 75, col 58 of module ViewMap: 24:48
    2221:0   |||line 75, col 54 to line 75, col 57 of module ViewMap: 24
    2221:0   line 76, col 28 to line 76, col 60 of module ViewMap: 23
    2221:0   |line 76, col 34 to line 76, col 60 of module ViewMap: 24
    2221:0   line 77, col 28 to line 77, col 43 of module ViewMap: 23
    2221:0   line 78, col 28 to line 78, col 55 of module ViewMap: 14
    2221:0   line 79, col 31 to line 79, col 42 of module ViewMap: 14
    2221:0   line 81, col 41 to line 81, col 64 of module ViewMap: 18
    2221:0   line 80, col 48 to line 80, col 54 of module ViewMap: 12
    2221:0   line 82, col 39 to line 82, col 42 of module ViewMap: 2
    2221:0   line 83, col 39 to line 83, col 55 of module ViewMap: 2
    2221:0   line 84, col 28 to line 84, col 60 of module ViewMap: 20
    2772:0 <Next line 88, col 1 to line 88, col 4 of module ViewMap (91 16 91 73)>: 0:0
    2221:0   line 91, col 17 to line 91, col 54 of module ViewMap: 11
    2221:0   line 91, col 60 to line 91, col 73 of module ViewMap: 0
    2774:0 <Inv line 99, col 1 to line 99, col 3 of module ViewMap>
    2221:0   line 99, col 8 to line 99, col 24 of module ViewMap: 14
    2202:0 End of statistics.
    2199:0 43 states generated, 14 distinct states found, 1 states left on queue.
    2194:0 The depth of the complete state graph search is 8.
---*)
