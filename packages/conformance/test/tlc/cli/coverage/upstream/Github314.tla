(*---
description: Ported from TLC's Github314CoverageTest.
source: tlatools/org.lamport.tlatools/test/tlc2/tool/coverage/Github314CoverageTest.java
outcome: success
config: |
  CONSTANT
  Nat <- [Naturals]MyNat
  \* No bug with Nat <- MyNat
  SPECIFICATION
  Spec
args:
  - -coverage
  - "9999"
  - -deadlock
---*)
---- MODULE Github314 ----
EXTENDS Naturals

\* Begin nested (base) module
   ---- MODULE Base ----
   EXTENDS Naturals

   VARIABLES x

   Spec == x = 0 /\ [][(x \in Nat /\ x' = x + 1)]_x
   =====
\* End nested (base) module

VARIABLES x

Spec == x = 0 /\ [][(x \in Nat /\ x' = x + 1)]_x
          
F == INSTANCE Base

MyNat == 0..1
====

(*--- recorded
all:
  exit: 0
  transcript: |-
    2190:0 Finished computing initial states: 1 distinct state generated at <date>.
    2193:0 Model checking completed. No error has been found.
      Estimates of the probability that TLC did not check all reachable states
      because two distinct states had the same fingerprint:
      calculated (optimistic):  val = 0.0
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <x line 29, col 11 to line 29, col 11 of module Github314>: 2
    2773:0 <Action line 31, col 9 to line 31, col 13 of module Github314>: 1:1
    2221:0   line 31, col 9 to line 31, col 13 of module Github314: 1
    2772:0 <Action line 31, col 22 to line 31, col 44 of module Github314>: 2:2
    2221:0   line 31, col 22 to line 31, col 30 of module Github314: 5
    2221:0   |line 31, col 22 to line 31, col 22 of module Github314: 3
    2221:0   |line 31, col 28 to line 31, col 30 of module Github314: 3
    2221:0   line 31, col 35 to line 31, col 44 of module Github314: 2
    2202:0 End of statistics.
    2199:0 3 states generated, 3 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 3.
    2268:0 The average outdegree of the complete state graph is 1 (minimum is 0, the maximum 1 and the 95th percentile is 1).
---*)
