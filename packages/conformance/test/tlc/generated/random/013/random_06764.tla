(*---
description: Evaluates a random set expression, seed 262, number 6764.
ref: tlc2/tool/impl/Tool.java#evalImpl
features:
  - random-expression
flags:
  - expression
contexts:
  - assume
outcome: any
---*)
---- MODULE random_06764 ----
EXTENDS Integers, Sequences, FiniteSets, Bags, TLC
Test == PrintT({b10370 \in (UNION {SubSeq(<<0, 2>>, ((SUBSET {1}) % 0), (-1 - 2)), [(CHOOSE r \in [a : {2, 1, 3}] : TRUE) EXCEPT !.a = Len(<<3, 1, 2>>)]}) : (LET b10371 == (-1 % b10370) IN Head(<<>>) < LET b10372 == LET b10373 == 0 IN b10370 IN ((1 :> 2))[b10372])})
====

(*--- recorded
all:
  exit: 10
  transcript: |-
    2105:1 Evaluating assumption line 15, col 8 to line 15, col 11 of module random_06764 failed.
    2154:0 Attempted to apply the operator overridden by the Java method
    public static tlc2.value.impl.IntValue tlc2.module.Integers.Mod(tlc2.value.impl.IntValue,tlc2.value.impl.IntValue),
    but it produced the following error:
    Cannot cast tlc2.value.impl.SubsetValue to tlc2.value.impl.IntValue
---*)
