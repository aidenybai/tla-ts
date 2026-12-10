(*---
description: Evaluates a random set expression, seed 262, number 887.
ref: tlc2/tool/impl/Tool.java#evalImpl
features:
  - random-expression
flags:
  - expression
contexts:
  - assume
outcome: any
---*)
---- MODULE random_00887 ----
EXTENDS Integers, Sequences, FiniteSets, Bags, TLC
Test == PrintT(((LET b1434 == ([x \in Nat |-> x + 1])[2] IN (-1) % ((DOMAIN [x \in Nat |-> x + 1]) \div Len(<<1, 2>>))) .. (([b1435 \in 2..1 |-> -1])[CASE TRUE -> 2147483647 [] OTHER -> FALSE] + Head((<<1, 2>> \o <<1, 2>>)))))
====

(*--- recorded
all:
  exit: 10
  transcript: |-
    2105:1 Evaluating assumption line 15, col 8 to line 15, col 11 of module random_00887 failed.
    2154:0 Attempted to apply the operator overridden by the Java method
    public static tlc2.value.impl.IntValue tlc2.module.Integers.Divide(tlc2.value.impl.IntValue,tlc2.value.impl.IntValue),
    but it produced the following error:
    Cannot cast tlc2.value.impl.UserValue to tlc2.value.impl.IntValue
---*)
