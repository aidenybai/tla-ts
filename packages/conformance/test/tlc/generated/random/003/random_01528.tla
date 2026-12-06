(*---
description: Evaluates a random set expression, seed 262, number 1528.
ref: tlc2/tool/impl/Tool.java#evalImpl
features:
  - random-expression
flags:
  - expression
contexts:
  - assume
outcome: any
---*)
---- MODULE random_01528 ----
EXTENDS Integers, Sequences, FiniteSets, Bags, TLC
Test == PrintT((UNION {(((2 .. 0) \cup [a |-> 2147483647, b |-> FALSE]) \cup (CASE FALSE -> 2147483647 [] OTHER -> 3 .. (1 * 0))), ({((SUBSET {1}) + b2426) : b2426 \in ({2, 1, 3} \ 2..1)} \cup (DOMAIN (3 :> -1)))}))
====

(*--- recorded
all:
  exit: 10
  transcript: |-
    2105:1 Evaluating assumption line 15, col 8 to line 15, col 11 of module random_01528 failed.
    2154:0 Attempted to apply the operator overridden by the Java method
    public static tlc2.value.impl.IntValue tlc2.module.Integers.Plus(tlc2.value.impl.IntValue,tlc2.value.impl.IntValue),
    but it produced the following error:
    Cannot cast tlc2.value.impl.SubsetValue to tlc2.value.impl.IntValue
---*)
