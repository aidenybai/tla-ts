(*---
description: Evaluates a random bool expression, seed 262, number 3482.
ref: tlc2/tool/impl/Tool.java#evalImpl
features:
  - random-expression
flags:
  - expression
contexts:
  - assume
outcome: any
---*)
---- MODULE random_03482 ----
EXTENDS Integers, Sequences, FiniteSets, Bags, TLC
Test == PrintT((({b5498 \in ((SUBSET {1}) \cup 1..3) : (\E b5499 \in {2, 1, 3} : FALSE)} \cup {b5500 \in {b5501 : b5501 \in 1..3} : (FALSE => <<1>>)}) \subseteq (DOMAIN [(CHOOSE f \in [{1, 2} \cap {2} -> {1, 2}] : TRUE) EXCEPT ![(1 + 7)] = (-3)])))
====

(*--- recorded
all:
  exit: 0
  transcript: |-
    2144:3 The EXCEPT was applied to non-existing fields of the value at
    line 14, col 172 to line 14, col 218 of module random_03482
    | FALSE
---*)
