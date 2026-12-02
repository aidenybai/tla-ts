(*---
description: Evaluates a random function expression, seed 262, number 7959.
ref: tlc2/tool/impl/Tool.java#evalImpl
features:
  - random-expression
flags:
  - expression
contexts:
  - assume
outcome: any
---*)
---- MODULE random_07959 ----
EXTENDS Integers, Sequences, FiniteSets, Bags, TLC
Test == PrintT([[[a |-> (0 \div 1), b |-> (TRUE /\ TRUE)] EXCEPT ![([[a |-> 1] EXCEPT !.a = 7]).a] = (([a |-> 1]).a - (3 + 7))] EXCEPT ![([[[x \in 1..2 |-> x] EXCEPT ![3] = 7] EXCEPT ![Head(<<1, 2>>)] = Cardinality({})] - (CASE TRUE -> -1 [] OTHER -> (SUBSET {1}) + ([a |-> 1]).a))] = ([b12285 \in (3 .. 1) |-> (0 - -1)])[Cardinality((2..1 \ {1}))]])
====

(*--- recorded
all:
  exit: 10
  transcript: |-
    2105:1 Evaluating assumption line 15, col 8 to line 15, col 11 of module random_07959 failed.
    Attempted to access record by a non-string argument: 7
---*)
