(*---
description: Evaluates a random int expression, seed 262, number 8667.
ref: tlc2/tool/impl/Tool.java#evalImpl
features:
  - random-expression
flags:
  - expression
contexts:
  - assume
outcome: any
---*)
---- MODULE random_08667 ----
EXTENDS Integers, Sequences, FiniteSets, Bags, TLC
Test == PrintT(Cardinality((DOMAIN ((CHOOSE f \in [{1, 2} -> {1, 2}] : TRUE) @@ (CHOOSE f \in [{} -> {1}] : TRUE)))))
====

(*--- recorded
all:
  exit: 0
  transcript: '| 2'
---*)
