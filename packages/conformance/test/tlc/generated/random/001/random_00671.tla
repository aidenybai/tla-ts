(*---
description: Evaluates a random record expression, seed 262, number 671.
ref: tlc2/tool/impl/Tool.java#evalImpl
features:
  - random-expression
flags:
  - expression
contexts:
  - assume
outcome: any
---*)
---- MODULE random_00671 ----
EXTENDS Integers, Sequences, FiniteSets, Bags, TLC
Test == PrintT([[[{0, 1} EXCEPT !.a = Head(<<>>)] EXCEPT !.a = ((3 - 7) \div (7 - 1))] EXCEPT !.a = @ + ((DOMAIN [[x \in Nat |-> x + 1] EXCEPT ![0] = 3]) + (LET b1116 == 0 IN b1116 \div (CHOOSE b1117 \in {1} : FALSE)))])
====

(*--- recorded
all:
  exit: 10
  transcript: |-
    2105:1 Evaluating assumption line 15, col 8 to line 15, col 11 of module random_00671 failed.
    Attempted to apply EXCEPT construct to the value {0, 1}.
---*)
