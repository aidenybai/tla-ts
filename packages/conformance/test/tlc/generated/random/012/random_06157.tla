(*---
description: Evaluates a random int expression, seed 262, number 6157.
ref: tlc2/tool/impl/Tool.java#evalImpl
features:
  - random-expression
flags:
  - expression
contexts:
  - assume
outcome: any
---*)
---- MODULE random_06157 ----
EXTENDS Integers, Sequences, FiniteSets, Bags, TLC
Test == PrintT((LET b9473 == Cardinality((2 .. 2)) IN IF ({} \subseteq Nat) THEN SubSeq(<<1>>, b9473, 7) ELSE (UNION {(SUBSET {1}), {}}) + (IF (3 = -1) THEN (-1 < -1) ELSE (-1) + LET b9474 == (2 \div 2147483647) IN ([x \in 1..2 |-> x])[b9474])))
====

(*--- recorded
all:
  exit: 10
  transcript: |-
    2105:1 Evaluating assumption line 15, col 8 to line 15, col 11 of module random_06157 failed.
    2183:0 The third argument of SubSeq must be in the domain of its first argument:
    <<1>>
    , but instead it is
    7
---*)
