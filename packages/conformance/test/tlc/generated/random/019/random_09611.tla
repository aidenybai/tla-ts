(*---
description: Evaluates a random function expression, seed 262, number 9611.
ref: tlc2/tool/impl/Tool.java#evalImpl
features:
  - random-expression
flags:
  - expression
contexts:
  - assume
outcome: any
---*)
---- MODULE random_09611 ----
EXTENDS Integers, Sequences, FiniteSets, Bags, TLC
Test == PrintT([b14923 \in ({(b14924 - b14924) : b14924 \in {b14925 : b14925 \in 2..1}} \ (DOMAIN (7 :> 7))) |-> ((DOMAIN (b14923 :> 1)) + (([a |-> 1] = [a |-> 1, b |-> TRUE]) * (3 - 2)))])
====

(*--- recorded
all:
  exit: 0
  transcript: '| <<>>'
---*)
