(*---
description: Evaluates a random bool expression, seed 262, number 3635.
ref: tlc2/tool/impl/Tool.java#evalImpl
features:
  - random-expression
flags:
  - expression
contexts:
  - assume
outcome: any
---*)
---- MODULE random_03635 ----
EXTENDS Integers, Sequences, FiniteSets, Bags, TLC
Test == PrintT(([a |-> ((2 + 7) - (1 - 2)), b |-> ((CHOOSE r \in [a : 2..1] : TRUE) = [[a |-> 1, b |-> TRUE] EXCEPT !.a = @ + 2147483647])] \in ({b5742 \in (1..3 \ {x \in 1..3 : x > 1}) : (\A b5743 \in (SUBSET {1}) : TRUE)} \cap ((-1 \div 1) .. (7 % [x \in Nat |-> x + 1])))))
====

(*--- recorded
all:
  exit: 10
  transcript: |-
    2105:1 Evaluating assumption line 15, col 8 to line 15, col 11 of module random_03635 failed.
    Attempted to compute the value of an expression of form
    CHOOSE x \in S: P, but no element of S satisfied P.
    line 14, col 53 to line 14, col 82 of module random_03635
---*)
