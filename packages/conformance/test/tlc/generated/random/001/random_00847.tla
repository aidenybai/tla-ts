(*---
description: Evaluates a random set expression, seed 262, number 847.
ref: tlc2/tool/impl/Tool.java#evalImpl
features:
  - random-expression
flags:
  - expression
contexts:
  - assume
outcome: any
---*)
---- MODULE random_00847 ----
EXTENDS Integers, Sequences, FiniteSets, Bags, TLC
Test == PrintT([a |-> ([[[a |-> 1] EXCEPT !.a = 1] EXCEPT !.a = (1 + 0)]).a, b |-> (([[a |-> 1, b |-> TRUE] EXCEPT !.a = 3] = [a |-> 2147483647, b |-> TRUE]) <=> ({3, -1} \subseteq (UNION {{1, 2}, (SUBSET {1})})))])
====

(*--- recorded
all:
  exit: 10
  transcript: |-
    2105:1 Evaluating assumption line 15, col 8 to line 15, col 11 of module random_00847 failed.
    Attempted to compare the set {} with the value:
    1
---*)
