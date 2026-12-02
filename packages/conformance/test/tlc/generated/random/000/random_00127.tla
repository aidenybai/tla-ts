(*---
description: Evaluates a random seq expression, seed 262, number 127.
ref: tlc2/tool/impl/Tool.java#evalImpl
features:
  - random-expression
flags:
  - expression
contexts:
  - assume
outcome: any
---*)
---- MODULE random_00127 ----
EXTENDS Integers, Sequences, FiniteSets, Bags, TLC
Test == PrintT(SubSeq([SortSeq(<<2, 0>>, LAMBDA p, q : p < q) EXCEPT ![1] = ((DOMAIN [x \in 1..2 |-> x]) * (CHOOSE b198 \in {1} : FALSE))], ([a |-> ([a |-> 1, b |-> TRUE]).a, b |-> [[a |-> 1, b |-> TRUE] EXCEPT !.a = @ + 0]]).a, (-Head((<<1>> \o <<3, 1, 2>>)))))
====

(*--- recorded
all:
  exit: 10
  transcript: |-
    2105:1 Evaluating assumption line 15, col 8 to line 15, col 11 of module random_00127 failed.
    Attempted to compute the value of an expression of form
    CHOOSE x \in S: P, but no element of S satisfied P.
    line 14, col 109 to line 14, col 135 of module random_00127
---*)
