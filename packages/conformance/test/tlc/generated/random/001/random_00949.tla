(*---
description: Evaluates a random set expression, seed 262, number 949.
ref: tlc2/tool/impl/Tool.java#evalImpl
features:
  - random-expression
flags:
  - expression
contexts:
  - assume
outcome: any
---*)
---- MODULE random_00949 ----
EXTENDS Integers, Sequences, FiniteSets, Bags, TLC
Test == PrintT(((((CHOOSE b1525 \in {2, 1, 3} : FALSE) \div (1 \div [x \in Nat |-> x + 1])) :> Cardinality(({1, 2} \cup {x \in 1..3 : x > 1}))) \ (LET b1526 == Tail(<<3, 1, 2>>) IN ((SUBSET {1}) % b1526) .. IF (\A b1527 \in {2, 1, 3} : FALSE) THEN (2147483647 % 3) ELSE ([x \in 1..2 |-> x])[-1])))
====

(*--- recorded
all:
  exit: 10
  transcript: |-
    2105:1 Evaluating assumption line 15, col 8 to line 15, col 11 of module random_00949 failed.
    Attempted to compute the value of an expression of form
    CHOOSE x \in S: P, but no element of S satisfied P.
    line 14, col 20 to line 14, col 53 of module random_00949
---*)
