(*---
description: -coverage counts the conjuncts, disjuncts, assignments and constraint of a step in a search that the typed tier finishes.
ref: tlc2/tool/impl/Tool.java#getNextStates
outcome: success
config: |
  INIT Init
  NEXT Next
  CONSTRAINT Small
  INVARIANT Inv
args:
  - -coverage
  - "9999"
---*)
---- MODULE engine_actions ----
EXTENDS Naturals
VARIABLES x, y, f

Vars == <<x, y>>
Init == x \in 0..9 /\ y \in 0..9 /\ f \in [0..2 -> 0..2]
Sum(n) == n + n
Move(step) == x' = (x + step) % 12 /\ UNCHANGED <<y, f>>
Set(i) ==
  /\ x % 3 = i
  /\ f' = [f EXCEPT ![i] = IF f[i] = 0 THEN (y + x) % 3 ELSE @ + Sum(x % 2)]
  /\ UNCHANGED Vars
  /\ f'[i] < 4
  /\ y' < x \/ x' = x
Pick ==
  /\ f[0] = 0 /\ x > 1 /\ y < 13
  /\ y' \in {y + 1, (y * 2) % 11}
  /\ UNCHANGED <<x, f>>
Reset ==
  /\ y > 5 => x < 9
  /\ IF x > 5 THEN y' = 0 ELSE y' = 1
  /\ x' = x
  /\ x' = x + 0
  /\ UNCHANGED x
  /\ UNCHANGED <<>>
  /\ UNCHANGED f
Next ==
  \/ \E step \in {1, y + 2} : Move(step)
  \/ x > 2 /\ y > 2 /\ \E step \in {x, y} : step > 7 /\ Move(step + 1)
  \/ \E i \in 0..2 : Set(i)
  \/ Pick
  \/ Reset
Small == x < 11 /\ y < 12
Inv == x + y < 60
====

(*--- recorded
all:
  exit: 0
  transcript: |-
    2269:0 Computed 2 initial states...
    2269:0 Computed 4 initial states...
    2269:0 Computed 8 initial states...
    2269:0 Computed 16 initial states...
    2269:0 Computed 32 initial states...
    2269:0 Computed 64 initial states...
    2269:0 Computed 128 initial states...
    2269:0 Computed 256 initial states...
    2269:0 Computed 512 initial states...
    2269:0 Computed 1024 initial states...
    2269:0 Computed 2048 initial states...
    2190:0 Finished computing initial states: 2700 distinct states generated at <date>.
    2193:0 Model checking completed. No error has been found.
      Estimates of the probability that TLC did not check all reachable states
      because two distinct states had the same fingerprint:
      calculated (optimistic):  val = 1.3E-11
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <f line 16, col 17 to line 16, col 17 of module engine_actions>: 66
    2779:0 <x line 16, col 11 to line 16, col 11 of module engine_actions>: 11
    2779:0 <y line 16, col 14 to line 16, col 14 of module engine_actions>: 12
    2773:0 <Init line 19, col 1 to line 19, col 4 of module engine_actions>: 2700:2700
    2221:0   line 19, col 9 to line 19, col 18 of module engine_actions: 1
    2221:0   line 19, col 23 to line 19, col 32 of module engine_actions: 10
    2221:0   line 19, col 37 to line 19, col 56 of module engine_actions: 2700
    2775:0   |line 19, col 43 to line 19, col 56 of module engine_actions: 100:8100
    2221:0   ||line 19, col 44 to line 19, col 47 of module engine_actions: 100
    2221:0   ||line 19, col 52 to line 19, col 55 of module engine_actions: 100
    2772:0 <Set line 22, col 1 to line 22, col 6 of module engine_actions>: 961:6000
    2221:0   line 23, col 6 to line 23, col 14 of module engine_actions: 29232
    2221:0   |line 23, col 6 to line 23, col 10 of module engine_actions: 23232
    2221:0   |line 23, col 14 to line 23, col 14 of module engine_actions: 23232
    2221:0   line 24, col 6 to line 24, col 76 of module engine_actions: 6000
    2221:0   |line 24, col 11 to line 24, col 76 of module engine_actions: 7744
    2221:0   ||line 24, col 12 to line 24, col 12 of module engine_actions: 7744
    2221:0   ||line 24, col 21 to line 24, col 75 of module engine_actions: 7744
    2221:0   ||line 24, col 28 to line 24, col 75 of module engine_actions: 7744
    2221:0   |||line 24, col 31 to line 24, col 38 of module engine_actions: 7744
    2221:0   |||line 24, col 45 to line 24, col 55 of module engine_actions: 1972
    2221:0   |||line 24, col 62 to line 24, col 75 of module engine_actions: 5772
    2221:0   line 25, col 6 to line 25, col 19 of module engine_actions: 6000
    2221:0   line 26, col 6 to line 26, col 14 of module engine_actions: 7744
    2221:0   line 27, col 6 to line 27, col 21 of module engine_actions: 6000
    2221:0   |line 27, col 6 to line 27, col 11 of module engine_actions: 6000
    2221:0   |line 27, col 16 to line 27, col 21 of module engine_actions: 3280
    2772:0 <Pick line 28, col 1 to line 28, col 4 of module engine_actions>: 448:3312
    2221:0   line 29, col 6 to line 29, col 13 of module engine_actions: 9472
    2221:0   |line 29, col 6 to line 29, col 9 of module engine_actions: 7744
    2221:0   line 29, col 18 to line 29, col 22 of module engine_actions: 1728
    2221:0   |line 29, col 18 to line 29, col 18 of module engine_actions: 2048
    2221:0   line 29, col 27 to line 29, col 32 of module engine_actions: 1728
    2221:0   line 30, col 6 to line 30, col 33 of module engine_actions: 3312
    2775:0   |line 30, col 13 to line 30, col 33 of module engine_actions: 1728:5040
    2221:0   ||line 30, col 14 to line 30, col 18 of module engine_actions: 1728
    2221:0   ||line 30, col 21 to line 30, col 32 of module engine_actions: 1728
    2221:0   line 31, col 6 to line 31, col 23 of module engine_actions: 3312
    2772:0 <Reset line 32, col 1 to line 32, col 5 of module engine_actions>: 163:7072
    2221:0   line 33, col 6 to line 33, col 19 of module engine_actions: 4224
    2221:0   |line 33, col 6 to line 33, col 10 of module engine_actions: 7744
    2221:0   |line 33, col 15 to line 33, col 19 of module engine_actions: 2848
    2221:0   ||line 33, col 15 to line 33, col 15 of module engine_actions: 3520
    2221:0   line 34, col 9 to line 34, col 13 of module engine_actions: 7072
    2221:0   line 34, col 20 to line 34, col 25 of module engine_actions: 2928
    2221:0   line 34, col 32 to line 34, col 37 of module engine_actions: 4144
    2221:0   line 35, col 6 to line 35, col 11 of module engine_actions: 7072
    2221:0   line 36, col 6 to line 36, col 15 of module engine_actions: 7072
    2221:0   line 37, col 6 to line 37, col 16 of module engine_actions: 7072
    2221:0   line 38, col 6 to line 38, col 19 of module engine_actions: 7072
    2221:0   line 39, col 6 to line 39, col 16 of module engine_actions: 7072
    2772:0 <Next line 40, col 1 to line 40, col 4 of module engine_actions (41 6 41 40)>: 3134:15488
    2221:0   line 21, col 15 to line 21, col 34 of module engine_actions: 15488
    2221:0   line 21, col 39 to line 21, col 56 of module engine_actions: 15488
    2221:0   line 41, col 36 to line 41, col 39 of module engine_actions: 15488
    2775:0   line 41, col 18 to line 41, col 27 of module engine_actions: 7744:23232
    2221:0   |line 41, col 22 to line 41, col 26 of module engine_actions: 7744
    2772:0 <Next line 40, col 1 to line 40, col 4 of module engine_actions (42 6 42 70)>: 338:3072
    2221:0   line 42, col 6 to line 42, col 10 of module engine_actions: 2624
    2221:0   |line 42, col 6 to line 42, col 6 of module engine_actions: 7744
    2221:0   line 42, col 15 to line 42, col 19 of module engine_actions: 2624
    2221:0   |line 42, col 15 to line 42, col 15 of module engine_actions: 5760
    2221:0   line 42, col 45 to line 42, col 52 of module engine_actions: 3072
    2221:0   |line 42, col 45 to line 42, col 48 of module engine_actions: 7952
    2221:0   line 21, col 15 to line 21, col 34 of module engine_actions: 3072
    2221:0   line 21, col 39 to line 21, col 56 of module engine_actions: 3072
    2221:0   line 42, col 62 to line 42, col 69 of module engine_actions: 3072
    2775:0   line 42, col 36 to line 42, col 41 of module engine_actions: 4224:12176
    2221:0   |line 42, col 37 to line 42, col 37 of module engine_actions: 4224
    2221:0   |line 42, col 40 to line 42, col 40 of module engine_actions: 4224
    2774:0 <Inv line 47, col 1 to line 47, col 3 of module engine_actions>
    2221:0   line 47, col 8 to line 47, col 17 of module engine_actions: 9280
    2778:0 <Small line 46, col 1 to line 46, col 5 of module engine_actions>: 36108:37644
    2221:0   line 46, col 10 to line 46, col 25 of module engine_actions: 37644
    2221:0   |line 46, col 10 to line 46, col 15 of module engine_actions: 37644
    2221:0   |line 46, col 20 to line 46, col 25 of module engine_actions: 36252
    2202:0 End of statistics.
    2199:0 37644 states generated, 7744 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 11.
    2268:0 The average outdegree of the complete state graph is 1 (minimum is 0, the maximum 4 and the 95th percentile is 2).
---*)
