(*---
description: Evaluates a random function expression, seed 262, number 565.
ref: tlc2/tool/impl/Tool.java#evalImpl
features:
  - random-expression
flags:
  - expression
contexts:
  - assume
outcome: any
---*)
---- MODULE random_00565 ----
EXTENDS Integers, Sequences, FiniteSets, Bags, TLC
Test == PrintT((([(CHOOSE f \in [{1, 2} \ {1} -> {1, 2}] : TRUE) EXCEPT ![((SUBSET {1}) % 3)] = (1 + 2147483647)] @@ [[b955 \in 3 |-> 1] EXCEPT ![(2147483647 - 0)] = {b956 \in {x \in 1..3 : x > 1} : TRUE}]) @@ [b957 \in (IF FALSE THEN [a |-> 1, b |-> TRUE] ELSE 2 :> (-2)) |-> ((-2147483647) * [[a |-> 1, b |-> TRUE] EXCEPT !.a = @ + b957])]))
====

(*--- recorded
all:
  exit: 10
  transcript: |-
    2105:1 Evaluating assumption line 15, col 8 to line 15, col 11 of module random_00565 failed.
    2154:0 Attempted to apply the operator overridden by the Java method
    public static tlc2.value.impl.IntValue tlc2.module.Integers.Mod(tlc2.value.impl.IntValue,tlc2.value.impl.IntValue),
    but it produced the following error:
    Cannot cast tlc2.value.impl.SubsetValue to tlc2.value.impl.IntValue
---*)
