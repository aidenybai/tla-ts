(*---
description: Evaluates a random bool expression, seed 262, number 3129.
ref: tlc2/tool/impl/Tool.java#evalImpl
features:
  - random-expression
flags:
  - expression
contexts:
  - assume
outcome: any
---*)
---- MODULE random_03129 ----
EXTENDS Integers, Sequences, FiniteSets, Bags, TLC
Test == PrintT(((((1..3 \cup {1, 2}) \ {b5000 \in {x \in 1..3 : x > 1} : FALSE}) \cup {((SUBSET {1}) + b5001) : b5001 \in (DOMAIN [a |-> 1, b |-> TRUE])}) = (((2147483647 .. 2147483647) \cap (1..3 \ 1..3)) \cap ((1..3 \cap 1..3) \cup (3 :> [a |-> 1, b |-> TRUE])))))
====

(*--- recorded
all:
  exit: 10
  transcript: |-
    2105:1 Evaluating assumption line 15, col 8 to line 15, col 11 of module random_03129 failed.
    2154:0 Attempted to apply the operator overridden by the Java method
    public static tlc2.value.impl.IntValue tlc2.module.Integers.Plus(tlc2.value.impl.IntValue,tlc2.value.impl.IntValue),
    but it produced the following error:
    Cannot cast tlc2.value.impl.StringValue to tlc2.value.impl.IntValue
---*)
