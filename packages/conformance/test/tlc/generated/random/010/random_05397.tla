(*---
description: Evaluates a random int expression, seed 262, number 5397.
ref: tlc2/tool/impl/Tool.java#evalImpl
features:
  - random-expression
flags:
  - expression
contexts:
  - assume
outcome: any
---*)
---- MODULE random_05397 ----
EXTENDS Integers, Sequences, FiniteSets, Bags, TLC
Test == PrintT((((UNION {(DOMAIN <<5, 6>>), {3, 3}}) + LET b8349 == (1 * 2) IN IF TRUE THEN 3 ELSE b8349) .. ((-(1 - -1)) * CASE ((SUBSET {1}) \subseteq {1, 2}) -> (0 \div 2) [] OTHER -> (CHOOSE b8350 \in 2..1 : TRUE))))
====

(*--- recorded
all:
  exit: 10
  transcript: |-
    2105:1 Evaluating assumption line 15, col 8 to line 15, col 11 of module random_05397 failed.
    2154:0 Attempted to apply the operator overridden by the Java method
    public static tlc2.value.impl.IntValue tlc2.module.Integers.Plus(tlc2.value.impl.IntValue,tlc2.value.impl.IntValue),
    but it produced the following error:
    Cannot cast tlc2.value.impl.UnionValue to tlc2.value.impl.IntValue
---*)
