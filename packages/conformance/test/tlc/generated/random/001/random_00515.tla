(*---
description: Evaluates a random int expression, seed 262, number 515.
ref: tlc2/tool/impl/Tool.java#evalImpl
features:
  - random-expression
flags:
  - expression
contexts:
  - assume
outcome: any
---*)
---- MODULE random_00515 ----
EXTENDS Integers, Sequences, FiniteSets, Bags, TLC
Test == PrintT((CHOOSE b866 \in {([[a |-> 1, b |-> TRUE] EXCEPT !.a = 1]).a : b867 \in (DOMAIN [b868 \in {} |-> b868])} : [[(CHOOSE r \in [a : 1..2] : TRUE) EXCEPT !.a = @ + Len(<<>>)] EXCEPT !.a = @ + LET b869 == (b866 * b866) IN (0 * b869)]))
====

(*--- recorded
all:
  exit: 10
  transcript: |-
    2105:1 Evaluating assumption line 15, col 8 to line 15, col 11 of module random_00515 failed.
    Attempted to compute the value of an expression of form
    CHOOSE x \in S: P, but no element of S satisfied P.
    line 14, col 17 to line 14, col 242 of module random_00515
---*)
