(*---
description: Evaluates a random seq expression, seed 262, number 4772.
ref: tlc2/tool/impl/Tool.java#evalImpl
features:
  - random-expression
flags:
  - expression
contexts:
  - assume
outcome: any
---*)
---- MODULE random_04772 ----
EXTENDS Integers, Sequences, FiniteSets, Bags, TLC
Test == PrintT(Append([Tail((2 :> 1)) EXCEPT ![1] = ((7 \div 0) \div (1 % 7))], CASE (~SubSeq(<<3, 1, 2>>, 2, 7)) -> (((SUBSET {1}) % 2147483647) \div (7 % 2147483647)) [] OTHER -> Head([<<3, 1, 2>> EXCEPT ![1] = 2])))
====

(*--- recorded
all:
  exit: 10
  transcript: |-
    2105:1 Evaluating assumption line 15, col 8 to line 15, col 11 of module random_04772 failed.
    2283:0 The argument of Tail should be a sequence, but instead it is:
    (2 :> 1)
---*)
