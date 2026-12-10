(*---
description: Evaluates a random set expression, seed 262, number 6118.
ref: tlc2/tool/impl/Tool.java#evalImpl
features:
  - random-expression
flags:
  - expression
contexts:
  - assume
outcome: any
---*)
---- MODULE random_06118 ----
EXTENDS Integers, Sequences, FiniteSets, Bags, TLC
Test == PrintT(({((DOMAIN FALSE) % (TRUE - 7)), (CHOOSE b9417 \in (DOMAIN <<5, 6>>) : ({x \in 1..3 : x > 1} \subseteq {2, 1, 3}))} \ {b9418 \in (Len(<<3, 1, 2>>) .. Head(<<1>>)) : ((3 .. [x \in 1..2 |-> x]) \subseteq {b9418 : b9419 \in Nat})}))
====

(*--- recorded
all:
  exit: 10
  transcript: |-
    2105:1 Evaluating assumption line 15, col 8 to line 15, col 11 of module random_06118 failed.
    Attempted to apply the operator DOMAIN to a non-function
    (a Boolean value)
    line 14, col 20 to line 14, col 31 of module random_06118
---*)
