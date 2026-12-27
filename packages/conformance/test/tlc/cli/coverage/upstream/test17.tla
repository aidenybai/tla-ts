(*---
description: Ported from TLC's Test17, with -coverage.
source: tlatools/org.lamport.tlatools/test/tlc2/tool/suite/Test17.java
outcome: success
config: |
  INIT
  Init
  NEXT
  Next
  INVARIANT Inv
args:
  - -coverage
  - "9999"
---*)
--------------- MODULE test17 -------------

(* Test of handling of handling expressions with primes. *)

EXTENDS TLC, Naturals, Sequences

VARIABLE x, y

Init == /\ Print("There should be two distinct states", TRUE)
        /\ x = 1
        /\ y = 1

f[i \in Nat ] == x'+ x + 2*i
g == [i \in {x'} |-> x+i]


Foo(a) == a' = x+1

Inv == TRUE

TNext == 
  /\ x' = x+1
  /\ x' = 2
  /\ \/ UNCHANGED y

     \/ /\ Print("Starting Test 1", TRUE)
        /\ y' = IF x' = 2 
                  THEN 1 
                   ELSE Assert(FALSE, "Failed Test 1")

     \/ /\ Print("Starting Test 2", TRUE)
        /\ IF x' = 2 
             THEN y' = 1 
             ELSE Assert(FALSE, "Failed Test 2")

     \/ /\ Print("Starting Test 3", TRUE)
        /\ x' # 2
        /\ Assert(FALSE, "Failed Test 3")

     \/ /\ Print("Starting Test 4", TRUE)
        /\ ~(\E i \in {x'} : i = 2)
        /\ Assert(FALSE, "Failed Test 4")

     \/ /\ Print("Starting Test 5", TRUE)
        /\ ~ (\A i \in {x'} : i = 2)
        /\ Assert(FALSE, "Failed Test 5")

     \/ /\ Print("Starting Test 6", TRUE)
        /\ (CHOOSE i \in {x'} : TRUE) # 2
        /\ Assert(FALSE, "Failed Test 6")

     \/ /\ Print("Starting Test 7", TRUE)
        /\ 2 \notin {x'}
        /\ Assert(FALSE, "Failed Test 7")

     \/ /\ Print("Starting Test 8", TRUE)
        /\ {i \in {x'} : TRUE} # {2}
        /\ Assert(FALSE, "Failed Test 8")

     \/ /\ Print("Starting Test 9", TRUE)
        /\ {i' : i \in {x'}} # {2}
        /\ Assert(FALSE, "Failed Test 9")

     \/ /\ Print("Starting Test 10", TRUE)
        /\ {2} \notin SUBSET {x'}
        /\ Assert(FALSE, "Failed Test 10")

     \/ /\ Print("Starting Test 11", TRUE)
        /\ {2} # UNION {{x'}, {}}
        /\ Assert(FALSE, "Failed Test 11")

     \/ /\ Print("Starting Test 12", TRUE)
        /\ f[1] # 5
        /\ Assert(FALSE, "Failed Test 12")

     \/ /\ Print("Starting Test 13", TRUE)
        /\ f[x'] # 7
        /\ Assert(FALSE, "Failed Test 13")

     \/ /\ Print("Starting Test 14", TRUE)
        /\ [f EXCEPT ![x'] = x'+x+3][2] # 6
        /\ Assert(FALSE, "Failed Test 14")

     \/ /\ Print("Starting Test 15", TRUE)
        /\ [f EXCEPT ![2] = x'+x+3][x'] # 6
        /\ Assert(FALSE, "Failed Test 15")

     \/ /\ Print("Starting Test 16", TRUE)
        /\ [{x'-1} -> {x'}] # {<<2>>}
        /\ Assert(FALSE, "Failed Test 16")

     \/ /\ Print("Starting Test 17", TRUE)
        /\ [{x',x} -> {x'}] # {<<2, 2>>}
        /\ Assert(FALSE, "Failed Test 17")

     \/ /\ Print("Starting Test 18", TRUE)
        /\ [{x',x} -> {x}] # {<<1, 1>>}
        /\ Assert(FALSE, "Failed Test 18")

     \/ /\ Print("Starting Test 19", TRUE)
        /\ x'=2 => x'=3
        /\ Assert(FALSE, "Failed Test 19")

     \/ /\ Print("Starting Test 20", TRUE)
        /\ CASE x'= x+1 -> FALSE
             [] x'# x+1 -> TRUE
        /\ Assert(FALSE, "Failed Test 20")

     \/ /\ Print("Starting Test 21", TRUE)
        /\ DOMAIN g # {2}
        /\ Assert(FALSE, "Failed Test 21")

     \/ /\ Print("Starting Test 22", TRUE)
        /\ g[2] # 3
        /\ Assert(FALSE, "Failed Test 22")

     \/ /\ Print("Starting Test 23", TRUE)
        /\ CASE x' # 2 -> Assert(FALSE, "Failed Test 23")
             [] x' = 2 -> y' = 1

     \/ /\ Print("Starting Test 24", TRUE)
        /\ ~Foo(x)
        /\ Assert(FALSE, "Failed Test 24")

     \/ /\ Print("Starting Test 25", TRUE)
        /\ ~Foo(x)
        /\ Assert(FALSE, "Failed Test 25")


Next == TNext \/ UNCHANGED <<x, y>>
=========================================

(*--- recorded
all:
  exit: 0
  transcript: |-
    2149:3 The invariant Inv is a constant-level formula (i.e., it contains no variables, primes, or temporal operators) and evaluates to TRUE. To assert constant-level formulas in your spec, use ASSUME ConstInv. If you optionally want to give the assumption a name, write ASSUME YourAssumption == ConstInv instead. See https://explain.tlapl.us/assumptions-and-invariants for additional details.
    | "There should be two distinct states"  TRUE
    2190:0 Finished computing initial states: 1 distinct state generated at <date>.
    | "Starting Test 1"  TRUE
    | "Starting Test 2"  TRUE
    | "Starting Test 3"  TRUE
    | "Starting Test 4"  TRUE
    | "Starting Test 5"  TRUE
    | "Starting Test 6"  TRUE
    | "Starting Test 7"  TRUE
    | "Starting Test 8"  TRUE
    | "Starting Test 9"  TRUE
    | "Starting Test 10"  TRUE
    | "Starting Test 11"  TRUE
    | "Starting Test 12"  TRUE
    | "Starting Test 13"  TRUE
    | "Starting Test 14"  TRUE
    | "Starting Test 15"  TRUE
    | "Starting Test 16"  TRUE
    | "Starting Test 17"  TRUE
    | "Starting Test 18"  TRUE
    | "Starting Test 19"  TRUE
    | "Starting Test 20"  TRUE
    | "Starting Test 21"  TRUE
    | "Starting Test 22"  TRUE
    | "Starting Test 23"  TRUE
    | "Starting Test 24"  TRUE
    | "Starting Test 25"  TRUE
    2193:0 Model checking completed. No error has been found.
      Estimates of the probability that TLC did not check all reachable states
      because two distinct states had the same fingerprint:
      calculated (optimistic):  val = 5.4E-19
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <x line 21, col 10 to line 21, col 10 of module test17>: 1
    2779:0 <y line 21, col 13 to line 21, col 13 of module test17>: 1
    2773:0 <Init line 23, col 1 to line 23, col 4 of module test17>: 1:1
    2221:0   line 23, col 9 to line 25, col 16 of module test17: 1
    2772:0 <TNext line 35, col 1 to line 35, col 5 of module test17>: 1:4
    2221:0   line 36, col 6 to line 36, col 13 of module test17: 1
    2221:0   |line 36, col 11 to line 36, col 13 of module test17: 2
    2221:0   line 37, col 6 to line 37, col 11 of module test17: 1
    2221:0   line 38, col 9 to line 38, col 19 of module test17: 1
    2221:0   line 40, col 9 to line 43, col 54 of module test17: 1
    2221:0   line 45, col 9 to line 48, col 48 of module test17: 1
    2221:0   line 50, col 9 to line 52, col 41 of module test17: 1
    2221:0   line 54, col 12 to line 54, col 41 of module test17: 1
    2221:0   line 55, col 12 to line 55, col 35 of module test17: 1
    2221:0   |line 55, col 14 to line 55, col 34 of module test17: 1
    2221:0   ||line 55, col 30 to line 55, col 34 of module test17: 1
    2775:0   ||line 55, col 23 to line 55, col 26 of module test17: 1:2
    2221:0   |||line 55, col 24 to line 55, col 25 of module test17: 1
    2221:0   line 58, col 12 to line 58, col 41 of module test17: 1
    2221:0   line 59, col 12 to line 59, col 36 of module test17: 1
    2221:0   |line 59, col 15 to line 59, col 35 of module test17: 1
    2221:0   ||line 59, col 31 to line 59, col 35 of module test17: 1
    2775:0   ||line 59, col 24 to line 59, col 27 of module test17: 1:2
    2221:0   |||line 59, col 25 to line 59, col 26 of module test17: 1
    2221:0   line 62, col 12 to line 62, col 41 of module test17: 1
    2221:0   line 63, col 12 to line 63, col 41 of module test17: 1
    2221:0   |line 63, col 13 to line 63, col 36 of module test17: 1
    2221:0   ||line 63, col 33 to line 63, col 36 of module test17: 1
    2775:0   ||line 63, col 26 to line 63, col 29 of module test17: 1:1
    2221:0   |||line 63, col 27 to line 63, col 28 of module test17: 1
    2221:0   line 66, col 9 to line 68, col 41 of module test17: 1
    2221:0   line 70, col 12 to line 70, col 41 of module test17: 1
    2221:0   line 71, col 12 to line 71, col 36 of module test17: 1
    2221:0   |line 71, col 12 to line 71, col 30 of module test17: 1
    2221:0   ||line 71, col 26 to line 71, col 29 of module test17: 1
    2775:0   ||line 71, col 19 to line 71, col 22 of module test17: 1:2
    2221:0   |||line 71, col 20 to line 71, col 21 of module test17: 1
    2221:0   |line 71, col 34 to line 71, col 36 of module test17: 1
    2221:0   line 74, col 12 to line 74, col 41 of module test17: 1
    2221:0   line 75, col 12 to line 75, col 34 of module test17: 1
    2221:0   |line 75, col 12 to line 75, col 28 of module test17: 1
    2221:0   ||line 75, col 13 to line 75, col 14 of module test17: 1
    2775:0   ||line 75, col 24 to line 75, col 27 of module test17: 1:2
    2221:0   |||line 75, col 25 to line 75, col 26 of module test17: 1
    2221:0   |line 75, col 32 to line 75, col 34 of module test17: 1
    2221:0   line 78, col 12 to line 78, col 42 of module test17: 1
    2221:0   line 79, col 12 to line 79, col 33 of module test17: 1
    2775:0   |line 79, col 12 to line 79, col 14 of module test17: 1:2
    2221:0   |line 79, col 23 to line 79, col 33 of module test17: 1
    2221:0   line 82, col 9 to line 84, col 42 of module test17: 1
    2221:0   line 86, col 9 to line 88, col 42 of module test17: 1
    2221:0   line 90, col 9 to line 92, col 42 of module test17: 1
    2221:0   line 94, col 9 to line 96, col 42 of module test17: 1
    2221:0   line 98, col 9 to line 100, col 42 of module test17: 1
    2221:0   line 102, col 12 to line 102, col 42 of module test17: 1
    2221:0   line 103, col 12 to line 103, col 37 of module test17: 1
    2775:0   |line 103, col 12 to line 103, col 27 of module test17: 1:2
    2221:0   ||line 103, col 13 to line 103, col 18 of module test17: 1
    2775:0   ||line 103, col 23 to line 103, col 26 of module test17: 1:2
    2221:0   |||line 103, col 24 to line 103, col 25 of module test17: 1
    2221:0   |line 103, col 31 to line 103, col 37 of module test17: 1
    2775:0   ||line 103, col 32 to line 103, col 36 of module test17: 1:1
    2221:0   line 106, col 12 to line 106, col 42 of module test17: 1
    2221:0   line 107, col 12 to line 107, col 40 of module test17: 1
    2775:0   |line 107, col 12 to line 107, col 27 of module test17: 1:3
    2221:0   ||line 107, col 13 to line 107, col 18 of module test17: 1
    2775:0   ||line 107, col 23 to line 107, col 26 of module test17: 1:5
    2221:0   |||line 107, col 24 to line 107, col 25 of module test17: 1
    2221:0   |line 107, col 31 to line 107, col 40 of module test17: 1
    2775:0   ||line 107, col 32 to line 107, col 39 of module test17: 1:2
    2221:0   line 110, col 12 to line 110, col 42 of module test17: 1
    2221:0   line 111, col 12 to line 111, col 39 of module test17: 1
    2775:0   |line 111, col 12 to line 111, col 26 of module test17: 1:3
    2221:0   ||line 111, col 13 to line 111, col 18 of module test17: 1
    2775:0   ||line 111, col 23 to line 111, col 25 of module test17: 1:5
    2221:0   |||line 111, col 24 to line 111, col 24 of module test17: 1
    2221:0   |line 111, col 30 to line 111, col 39 of module test17: 1
    2775:0   ||line 111, col 31 to line 111, col 38 of module test17: 1:2
    2221:0   line 114, col 12 to line 114, col 42 of module test17: 1
    2221:0   line 115, col 12 to line 115, col 15 of module test17: 1
    2221:0   line 115, col 20 to line 115, col 23 of module test17: 0
    2221:0   line 118, col 9 to line 121, col 42 of module test17: 1
    2221:0   line 123, col 12 to line 123, col 42 of module test17: 1
    2221:0   line 124, col 12 to line 124, col 25 of module test17: 1
    2221:0   |line 124, col 12 to line 124, col 19 of module test17: 1
    2221:0   ||line 124, col 19 to line 124, col 19 of module test17: 1
    2775:0   |||line 28, col 6 to line 28, col 25 of module test17: 1:1
    2221:0   ||||line 28, col 22 to line 28, col 24 of module test17: 1
    2775:0   ||||line 28, col 13 to line 28, col 16 of module test17: 1:2
    2221:0   |||||line 28, col 14 to line 28, col 15 of module test17: 1
    2221:0   |line 124, col 23 to line 124, col 25 of module test17: 1
    2221:0   line 127, col 9 to line 129, col 42 of module test17: 1
    2221:0   line 131, col 9 to line 133, col 32 of module test17: 1
    2221:0   line 135, col 9 to line 137, col 42 of module test17: 1
    2221:0   line 139, col 9 to line 141, col 42 of module test17: 1
    2772:0 <Next line 144, col 1 to line 144, col 4 of module test17 (144 18 144 35)>: 0:2
    2221:0   line 144, col 18 to line 144, col 35 of module test17: 2
    2202:0 End of statistics.
    2199:0 7 states generated, 2 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 2.
    2268:0 The average outdegree of the complete state graph is 1 (minimum is 0, the maximum 1 and the 95th percentile is 1).
---*)
