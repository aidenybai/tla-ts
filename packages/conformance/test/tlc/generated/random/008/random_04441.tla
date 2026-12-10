(*---
description: Evaluates a random bool expression, seed 262, number 4441.
ref: tlc2/tool/impl/Tool.java#evalImpl
features:
  - random-expression
flags:
  - expression
contexts:
  - assume
outcome: any
---*)
---- MODULE random_04441 ----
EXTENDS Integers, Sequences, FiniteSets, Bags, TLC
Test == PrintT((CASE (Len([x \in 1..2 |-> x]) = Cardinality((SUBSET {1}))) -> ((DOMAIN (1 :> 2)) - (3 % (1 :> 2))) [] OTHER -> ([[x \in Nat |-> x + 1] EXCEPT ![3] = 3])[Cardinality({1})] = (Cardinality((UNION {[a |-> 1], 2..1})) % ((2147483647 * 0) \div ([a |-> 1, b |-> TRUE]).a))))
====

(*--- recorded
all:
  exit: 10
  transcript: |-
    2105:1 Evaluating assumption line 15, col 8 to line 15, col 11 of module random_04441 failed.
    2154:0 Attempted to apply the operator overridden by the Java method
    public static tlc2.value.impl.IntValue tlc2.module.Integers.Mod(tlc2.value.impl.IntValue,tlc2.value.impl.IntValue),
    but it produced the following error:
    Cannot cast tlc2.value.impl.FcnRcdValue to tlc2.value.impl.IntValue
---*)
