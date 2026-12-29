(*---
description: -coverage charges a function constructor for each conversion to a sequence, a record or a function with a sorted domain.
ref: tlc2/value/impl/FcnLambdaValue.java#toFcnRcd
outcome: success
config: |
  INIT Init
  NEXT Next
  CHECK_DEADLOCK FALSE
  INVARIANTS Lengths Ends Reused Nested Applied Filtered Changed Records Pairs Domains
args:
  - -coverage
  - "9999"
---*)
---- MODULE lazy_functions ----
EXTENDS Naturals, Sequences
VARIABLES n, queue, table
Double(k) == [i \in 1..k |-> 2 * i]
Init == n = 0 /\ queue = <<>> /\ table = [name \in {"a", "b"} |-> 0]
Next == /\ n < 4
        /\ n' = n + 1
        /\ \/ queue' = Append(Double(n), n)
           \/ queue' = Double(n) \o queue /\ Len(queue) < 5
        /\ table' = [name \in DOMAIN table |-> table[name] + n]
Lengths == Len(Double(n)) = n /\ SubSeq(Double(4), 1, n) = Double(n)
Ends == n > 0 => Head(Double(n)) = 2 /\ Tail(Double(n)) = [i \in 1..(n - 1) |-> 2 * i + 2]
Applied == [i \in {j \in 1..5 : j > n} |-> i][5] = 5
Filtered == [i \in {j \in 1..5 : j > n} |-> i] = [i \in (n + 1)..5 |-> i]
Reused == LET doubled == [i \in UNION {1..n, {n + 1}} |-> i + i] IN doubled # <<9>> /\ Len(Append(doubled, 0)) = n + 2
Changed == [Double(4) EXCEPT ![2] = @ + n][2] = 4 + n
Records == [name \in {"a", "b"} |-> n] = [a |-> n, b |-> n]
Pairs == [p \in (1..2) \X (1..n) |-> p[1]] = [i \in 1..2, j \in 1..n |-> i]
Nested == [choice \in [{i \in UNION {1..2, {n}} : i > 1} -> {n}] |-> choice[2]] # [choice \in [{1} -> {n}] |-> n]
Domains == DOMAIN [e \in {n, n + 1} \cup {9} |-> e] = {n, n + 1, 9}
====

(*--- recorded
all:
  exit: 0
  transcript: |-
    2190:0 Finished computing initial states: 1 distinct state generated at <date>.
    2193:0 Model checking completed. No error has been found.
      Estimates of the probability that TLC did not check all reachable states
      because two distinct states had the same fingerprint:
      calculated (optimistic):  val = 4.2E-18
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <table line 16, col 21 to line 16, col 25 of module lazy_functions>: 4
    2779:0 <n line 16, col 11 to line 16, col 11 of module lazy_functions>: 4
    2779:0 <queue line 16, col 14 to line 16, col 18 of module lazy_functions>: 11
    2773:0 <Init line 18, col 1 to line 18, col 4 of module lazy_functions>: 1:1
    2221:0   line 18, col 9 to line 18, col 29 of module lazy_functions: 1
    2221:0   line 18, col 34 to line 18, col 68 of module lazy_functions: 1
    2775:0   |line 18, col 42 to line 18, col 68 of module lazy_functions: 1:2
    2775:0   ||line 18, col 52 to line 18, col 61 of module lazy_functions: 1:3
    2772:0 <Next line 19, col 1 to line 19, col 4 of module lazy_functions>: 12:18
    2221:0   line 19, col 12 to line 19, col 16 of module lazy_functions: 9
    2221:0   |line 19, col 12 to line 19, col 12 of module lazy_functions: 13
    2221:0   line 20, col 12 to line 20, col 21 of module lazy_functions: 9
    2221:0   line 21, col 15 to line 21, col 43 of module lazy_functions: 9
    2221:0   |line 21, col 24 to line 21, col 43 of module lazy_functions: 9
    2221:0   ||line 21, col 31 to line 21, col 39 of module lazy_functions: 9
    2775:0   |||line 17, col 14 to line 17, col 35 of module lazy_functions: 9:17
    2221:0   ||||line 17, col 30 to line 17, col 34 of module lazy_functions: 17
    2221:0   ||||line 17, col 21 to line 17, col 24 of module lazy_functions: 9
    2221:0   |||line 21, col 38 to line 21, col 38 of module lazy_functions: 9
    2221:0   ||line 21, col 42 to line 21, col 42 of module lazy_functions: 9
    2221:0   line 22, col 15 to line 22, col 41 of module lazy_functions: 9
    2221:0   |line 22, col 24 to line 22, col 41 of module lazy_functions: 9
    2221:0   ||line 22, col 24 to line 22, col 32 of module lazy_functions: 9
    2775:0   |||line 17, col 14 to line 17, col 35 of module lazy_functions: 9:17
    2221:0   ||||line 17, col 30 to line 17, col 34 of module lazy_functions: 17
    2221:0   ||||line 17, col 21 to line 17, col 24 of module lazy_functions: 9
    2221:0   |||line 22, col 31 to line 22, col 31 of module lazy_functions: 9
    2221:0   ||line 22, col 37 to line 22, col 41 of module lazy_functions: 9
    2221:0   line 22, col 46 to line 22, col 59 of module lazy_functions: 9
    2221:0   line 23, col 12 to line 23, col 63 of module lazy_functions: 18
    2775:0   |line 23, col 21 to line 23, col 63 of module lazy_functions: 18:36
    2221:0   ||line 23, col 48 to line 23, col 62 of module lazy_functions: 36
    2221:0   ||line 23, col 31 to line 23, col 42 of module lazy_functions: 18
    2774:0 <Lengths line 24, col 1 to line 24, col 7 of module lazy_functions>
    2221:0   line 24, col 12 to line 24, col 68 of module lazy_functions: 13
    2221:0   |line 24, col 12 to line 24, col 29 of module lazy_functions: 13
    2221:0   ||line 24, col 12 to line 24, col 25 of module lazy_functions: 13
    2221:0   |||line 24, col 16 to line 24, col 24 of module lazy_functions: 13
    2775:0   ||||line 17, col 14 to line 17, col 35 of module lazy_functions: 13:33
    2221:0   |||||line 17, col 30 to line 17, col 34 of module lazy_functions: 33
    2221:0   |||||line 17, col 21 to line 17, col 24 of module lazy_functions: 13
    2221:0   ||||line 24, col 23 to line 24, col 23 of module lazy_functions: 13
    2221:0   ||line 24, col 29 to line 24, col 29 of module lazy_functions: 13
    2221:0   |line 24, col 34 to line 24, col 68 of module lazy_functions: 13
    2221:0   ||line 24, col 34 to line 24, col 56 of module lazy_functions: 13
    2221:0   |||line 24, col 41 to line 24, col 49 of module lazy_functions: 13
    2775:0   ||||line 17, col 14 to line 17, col 35 of module lazy_functions: 13:52
    2221:0   |||||line 17, col 30 to line 17, col 34 of module lazy_functions: 52
    2221:0   |||||line 17, col 21 to line 17, col 24 of module lazy_functions: 13
    2221:0   |||line 24, col 55 to line 24, col 55 of module lazy_functions: 13
    2221:0   ||line 24, col 60 to line 24, col 68 of module lazy_functions: 13
    2775:0   |||line 17, col 14 to line 17, col 35 of module lazy_functions: 13:33
    2221:0   ||||line 17, col 30 to line 17, col 34 of module lazy_functions: 33
    2221:0   ||||line 17, col 21 to line 17, col 24 of module lazy_functions: 13
    2221:0   |||line 24, col 67 to line 24, col 67 of module lazy_functions: 13
    2774:0 <Ends line 25, col 1 to line 25, col 4 of module lazy_functions>
    2221:0   line 25, col 9 to line 25, col 90 of module lazy_functions: 13
    2221:0   |line 25, col 9 to line 25, col 13 of module lazy_functions: 13
    2221:0   |line 25, col 18 to line 25, col 90 of module lazy_functions: 12
    2221:0   ||line 25, col 18 to line 25, col 36 of module lazy_functions: 12
    2221:0   |||line 25, col 18 to line 25, col 32 of module lazy_functions: 12
    2221:0   ||||line 25, col 23 to line 25, col 31 of module lazy_functions: 12
    2775:0   |||||line 17, col 14 to line 17, col 35 of module lazy_functions: 12:33
    2221:0   ||||||line 17, col 30 to line 17, col 34 of module lazy_functions: 33
    2221:0   ||||||line 17, col 21 to line 17, col 24 of module lazy_functions: 12
    2221:0   |||||line 25, col 30 to line 25, col 30 of module lazy_functions: 12
    2221:0   ||line 25, col 41 to line 25, col 90 of module lazy_functions: 12
    2221:0   |||line 25, col 41 to line 25, col 55 of module lazy_functions: 12
    2221:0   ||||line 25, col 46 to line 25, col 54 of module lazy_functions: 12
    2775:0   |||||line 17, col 14 to line 17, col 35 of module lazy_functions: 12:33
    2221:0   ||||||line 17, col 30 to line 17, col 34 of module lazy_functions: 33
    2221:0   ||||||line 17, col 21 to line 17, col 24 of module lazy_functions: 12
    2221:0   |||||line 25, col 53 to line 25, col 53 of module lazy_functions: 12
    2775:0   |||line 25, col 59 to line 25, col 90 of module lazy_functions: 12:21
    2221:0   ||||line 25, col 81 to line 25, col 89 of module lazy_functions: 21
    2221:0   ||||line 25, col 66 to line 25, col 75 of module lazy_functions: 12
    2774:0 <Reused line 28, col 1 to line 28, col 6 of module lazy_functions>
    2775:0   line 28, col 26 to line 28, col 64 of module lazy_functions: 13:92
    2221:0   |line 28, col 59 to line 28, col 63 of module lazy_functions: 46
    2221:0   |line 28, col 33 to line 28, col 53 of module lazy_functions: 13
    2775:0   ||line 28, col 39 to line 28, col 53 of module lazy_functions: 13:203
    2221:0   |||line 28, col 40 to line 28, col 43 of module lazy_functions: 13
    2775:0   |||line 28, col 46 to line 28, col 52 of module lazy_functions: 13:26
    2221:0   ||||line 28, col 47 to line 28, col 51 of module lazy_functions: 13
    2221:0   line 28, col 69 to line 28, col 118 of module lazy_functions: 13
    2221:0   |line 28, col 69 to line 28, col 83 of module lazy_functions: 13
    2221:0   ||line 28, col 69 to line 28, col 75 of module lazy_functions: 13
    2775:0   ||line 28, col 79 to line 28, col 83 of module lazy_functions: 13:13
    2221:0   |line 28, col 88 to line 28, col 118 of module lazy_functions: 13
    2774:0 <Nested line 32, col 1 to line 32, col 6 of module lazy_functions>
    2221:0   line 32, col 11 to line 32, col 113 of module lazy_functions: 13
    2775:0   |line 32, col 11 to line 32, col 79 of module lazy_functions: 13:13
    2221:0   ||line 32, col 70 to line 32, col 78 of module lazy_functions: 13
    2775:0   ||line 32, col 23 to line 32, col 64 of module lazy_functions: 13:20
    2775:0   |||line 32, col 24 to line 32, col 56 of module lazy_functions: 13:100
    2221:0   ||||line 32, col 51 to line 32, col 55 of module lazy_functions: 77
    2221:0   ||||line 32, col 31 to line 32, col 47 of module lazy_functions: 13
    2775:0   |||||line 32, col 37 to line 32, col 47 of module lazy_functions: 13:167
    2221:0   ||||||line 32, col 38 to line 32, col 41 of module lazy_functions: 13
    2775:0   ||||||line 32, col 44 to line 32, col 46 of module lazy_functions: 13:58
    2221:0   |||||||line 32, col 45 to line 32, col 45 of module lazy_functions: 13
    2775:0   |||line 32, col 61 to line 32, col 63 of module lazy_functions: 13:47
    2221:0   ||||line 32, col 62 to line 32, col 62 of module lazy_functions: 13
    2775:0   |line 32, col 83 to line 32, col 113 of module lazy_functions: 13:13
    2221:0   ||line 32, col 112 to line 32, col 112 of module lazy_functions: 13
    2775:0   ||line 32, col 95 to line 32, col 106 of module lazy_functions: 13:13
    2221:0   |||line 32, col 96 to line 32, col 98 of module lazy_functions: 13
    2775:0   |||line 32, col 103 to line 32, col 105 of module lazy_functions: 13:26
    2221:0   ||||line 32, col 104 to line 32, col 104 of module lazy_functions: 13
    2774:0 <Applied line 26, col 1 to line 26, col 7 of module lazy_functions>
    2221:0   line 26, col 12 to line 26, col 52 of module lazy_functions: 13
    2221:0   |line 26, col 12 to line 26, col 48 of module lazy_functions: 13
    2221:0   ||line 26, col 12 to line 26, col 45 of module lazy_functions: 13
    2221:0   |||line 26, col 44 to line 26, col 44 of module lazy_functions: 13
    2221:0   |||line 26, col 19 to line 26, col 38 of module lazy_functions: 13
    2221:0   ||||line 26, col 33 to line 26, col 37 of module lazy_functions: 65
    2221:0   ||||line 26, col 26 to line 26, col 29 of module lazy_functions: 13
    2774:0 <Filtered line 27, col 1 to line 27, col 8 of module lazy_functions>
    2221:0   line 27, col 13 to line 27, col 73 of module lazy_functions: 13
    2775:0   |line 27, col 13 to line 27, col 46 of module lazy_functions: 13:32
    2221:0   ||line 27, col 45 to line 27, col 45 of module lazy_functions: 32
    2775:0   ||line 27, col 20 to line 27, col 39 of module lazy_functions: 13:45
    2221:0   |||line 27, col 34 to line 27, col 38 of module lazy_functions: 65
    2221:0   |||line 27, col 27 to line 27, col 30 of module lazy_functions: 13
    2775:0   |line 27, col 50 to line 27, col 73 of module lazy_functions: 13:32
    2221:0   ||line 27, col 72 to line 27, col 72 of module lazy_functions: 32
    2221:0   ||line 27, col 57 to line 27, col 66 of module lazy_functions: 13
    2774:0 <Changed line 29, col 1 to line 29, col 7 of module lazy_functions>
    2221:0   line 29, col 12 to line 29, col 53 of module lazy_functions: 13
    2774:0 <Records line 30, col 1 to line 30, col 7 of module lazy_functions>
    2221:0   line 30, col 12 to line 30, col 59 of module lazy_functions: 13
    2775:0   |line 30, col 12 to line 30, col 38 of module lazy_functions: 13:26
    2221:0   ||line 30, col 37 to line 30, col 37 of module lazy_functions: 26
    2775:0   ||line 30, col 22 to line 30, col 31 of module lazy_functions: 13:39
    2775:0   |line 30, col 42 to line 30, col 59 of module lazy_functions: 13:26
    2221:0   ||line 30, col 43 to line 30, col 49 of module lazy_functions: 13
    2221:0   ||line 30, col 52 to line 30, col 58 of module lazy_functions: 13
    2774:0 <Pairs line 31, col 1 to line 31, col 5 of module lazy_functions>
    2221:0   line 31, col 10 to line 31, col 75 of module lazy_functions: 13
    2775:0   |line 31, col 10 to line 31, col 42 of module lazy_functions: 13:66
    2221:0   ||line 31, col 38 to line 31, col 41 of module lazy_functions: 66
    2775:0   ||line 31, col 17 to line 31, col 32 of module lazy_functions: 13:132
    2221:0   |||line 31, col 18 to line 31, col 21 of module lazy_functions: 13
    2221:0   |||line 31, col 28 to line 31, col 31 of module lazy_functions: 13
    2775:0   |line 31, col 46 to line 31, col 75 of module lazy_functions: 13:66
    2221:0   ||line 31, col 74 to line 31, col 74 of module lazy_functions: 66
    2221:0   ||line 31, col 53 to line 31, col 56 of module lazy_functions: 13
    2221:0   ||line 31, col 65 to line 31, col 68 of module lazy_functions: 13
    2774:0 <Domains line 33, col 1 to line 33, col 7 of module lazy_functions>
    2221:0   line 33, col 12 to line 33, col 67 of module lazy_functions: 13
    2221:0   |line 33, col 12 to line 33, col 51 of module lazy_functions: 13
    2775:0   ||line 33, col 19 to line 33, col 51 of module lazy_functions: 13:39
    2221:0   |||line 33, col 50 to line 33, col 50 of module lazy_functions: 39
    2221:0   |||line 33, col 26 to line 33, col 44 of module lazy_functions: 13
    2221:0   ||||line 33, col 26 to line 33, col 35 of module lazy_functions: 13
    2775:0   ||||line 33, col 42 to line 33, col 44 of module lazy_functions: 13:26
    2221:0   |line 33, col 55 to line 33, col 67 of module lazy_functions: 13
    2202:0 End of statistics.
    2199:0 19 states generated, 13 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 5.
    2268:0 The average outdegree of the complete state graph is 1 (minimum is 0, the maximum 2 and the 95th percentile is 2).
---*)
