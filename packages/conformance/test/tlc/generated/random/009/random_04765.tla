(*---
description: Evaluates a random set expression, seed 262, number 4765.
ref: tlc2/tool/impl/Tool.java#evalImpl
features:
  - random-expression
flags:
  - expression
contexts:
  - assume
outcome: any
---*)
---- MODULE random_04765 ----
EXTENDS Integers, Sequences, FiniteSets, Bags, TLC
Test == PrintT({((DOMAIN (b7442 :> b7442)) + (CHOOSE b7443 \in (DOMAIN [x \in 1..2 |-> x]) : (\E b7444 \in {x \in 1..3 : x > 1} : TRUE))) : b7442 \in ((DOMAIN (<<5, 6>> @@ (1 :> 2))) \cup {(1 % 2), Head(<<1, 2>>)})})
====

(*--- recorded
all:
  exit: 10
  transcript: |-
    2105:1 Evaluating assumption line 15, col 8 to line 15, col 11 of module random_04765 failed.
    2154:0 Attempted to apply the operator overridden by the Java method
    public static tlc2.value.impl.IntValue tlc2.module.Integers.Plus(tlc2.value.impl.IntValue,tlc2.value.impl.IntValue),
    but it produced the following error:
    Cannot cast tlc2.value.impl.SetEnumValue to tlc2.value.impl.IntValue
---*)
