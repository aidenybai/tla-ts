(*---
description: Evaluates a random record expression, seed 262, number 3027.
ref: tlc2/tool/impl/Tool.java#evalImpl
features:
  - random-expression
flags:
  - expression
contexts:
  - assume
outcome: any
---*)
---- MODULE random_03027 ----
EXTENDS Integers, Sequences, FiniteSets, Bags, TLC
Test == PrintT([[[[a |-> -1, b |-> 0] EXCEPT !.a = @ + CASE FALSE -> 0 [] OTHER -> 0] EXCEPT !.a = @ + Len((<<>> \o <<1, 2>>))] EXCEPT !.a = @ + (Len((<<1>> \o <<>>)) - (Len(<<1>>) + ((SUBSET {1}) % 0)))])
====

(*--- recorded
all:
  exit: 10
  transcript: |-
    2105:1 Evaluating assumption line 15, col 8 to line 15, col 11 of module random_03027 failed.
    2154:0 Attempted to apply the operator overridden by the Java method
    public static tlc2.value.impl.IntValue tlc2.module.Integers.Mod(tlc2.value.impl.IntValue,tlc2.value.impl.IntValue),
    but it produced the following error:
    Cannot cast tlc2.value.impl.SubsetValue to tlc2.value.impl.IntValue
---*)
