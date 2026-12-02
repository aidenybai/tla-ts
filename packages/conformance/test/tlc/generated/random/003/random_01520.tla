(*---
description: Evaluates a random seq expression, seed 262, number 1520.
ref: tlc2/tool/impl/Tool.java#evalImpl
features:
  - random-expression
flags:
  - expression
contexts:
  - assume
outcome: any
---*)
---- MODULE random_01520 ----
EXTENDS Integers, Sequences, FiniteSets, Bags, TLC
Test == PrintT(Append([<<LET b2420 == [x \in 1..2 |-> x] IN 2, IF FALSE THEN 3 ELSE 2>> EXCEPT ![1] = ((UNION {(SUBSET {1}), {2, 1, 3}}) - Len(<<1>>))], ((CHOOSE f \in [{1, 2} \cap {2} -> {1, 2} \ {1}] : TRUE))[((7 % 2147483647) \div {-1, {}})]))
====

(*--- recorded
all:
  exit: 10
  transcript: |-
    2105:1 Evaluating assumption line 15, col 8 to line 15, col 11 of module random_01520 failed.
    2154:0 Attempted to apply the operator overridden by the Java method
    public static tlc2.value.impl.IntValue tlc2.module.Integers.Minus(tlc2.value.impl.IntValue,tlc2.value.impl.IntValue),
    but it produced the following error:
    Cannot cast tlc2.value.impl.UnionValue to tlc2.value.impl.IntValue
---*)
