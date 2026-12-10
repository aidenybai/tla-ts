(*---
description: Evaluates a random set expression, seed 262, number 869.
ref: tlc2/tool/impl/Tool.java#evalImpl
features:
  - random-expression
flags:
  - expression
contexts:
  - assume
outcome: any
---*)
---- MODULE random_00869 ----
EXTENDS Integers, Sequences, FiniteSets, Bags, TLC
Test == PrintT(((UNION {{Cardinality({1}) : b1411 \in ({x \in 1..3 : x > 1} \ [x \in Nat |-> x + 1])}, {(<<1>> \o <<3, 1, 2>>), Len(<<1, 2>>)}}) \ ([[[a |-> 1, b |-> TRUE] EXCEPT !.a = 2147483647] EXCEPT !.a = (UNION {2..1, {}})] = [a |-> Len(<<1, 2>>), b |-> Tail([a |-> 1, b |-> TRUE])])))
====

(*--- recorded
all:
  exit: 10
  transcript: |-
    2105:1 Evaluating assumption line 15, col 8 to line 15, col 11 of module random_00869 failed.
    Attempted to check if the value:
    2
    is an element of the function [x \in Nat |-> <expression line 14, col 94 to line 14, col 98 of module random_00869>]
---*)
