(*---
description: Evaluates a random int expression, seed 262, number 5273.
ref: tlc2/tool/impl/Tool.java#evalImpl
features:
  - random-expression
flags:
  - expression
contexts:
  - assume
outcome: any
---*)
---- MODULE random_05273 ----
EXTENDS Integers, Sequences, FiniteSets, Bags, TLC
Test == PrintT(CASE (\E b8160 \in ({b8161 : b8161 \in {1}} \ (UNION {(SUBSET {1}), Nat})) : ((CHOOSE b8162 \in Nat : FALSE) < ([x \in Nat |-> x + 1])[b8160])) -> Head(SubSeq(<<2147483647, -1>>, (CHOOSE b8163 \in {x \in 1..3 : x > 1} : FALSE), Head(<<1>>))) [] OTHER -> (-Head([<<1>> EXCEPT ![1] = 3])))
====

(*--- recorded
all:
  exit: 10
  transcript: |-
    2105:1 Evaluating assumption line 15, col 8 to line 15, col 11 of module random_05273 failed.
    Attempted to compare overridden value Nat with non-overridden value:
    {{}, {1}}
---*)
