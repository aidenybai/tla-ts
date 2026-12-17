(*---
description: Evaluates a random record expression, seed 262, number 6778.
ref: tlc2/tool/impl/Tool.java#evalImpl
features:
  - random-expression
flags:
  - expression
contexts:
  - assume
outcome: any
---*)
---- MODULE random_06778 ----
EXTENDS Integers, Sequences, FiniteSets, Bags, TLC
Test == PrintT([a |-> CASE (\E b10396 \in (DOMAIN [x \in Nat |-> x + 1]) : (<<1>> = (1 :> 2))) -> Len(<<2, 7>>) [] OTHER -> (-Head(<<1, 2>>)), b |-> (~(({2, 1, 3} \cap {1, 2}) \subseteq (1..3 \cup {1})))])
====

(*--- recorded
all:
  exit: 10
  transcript: |-
    2105:1 Evaluating assumption line 15, col 8 to line 15, col 11 of module random_06778 failed.
    TLC encountered the non-enumerable quantifier bound
    Nat
    line 14, col 44 to line 14, col 71 of module random_06778
    The set Nat contains infinitely many elements. As a result, TLC cannot evaluate expressions that
    universally (\A) or existentially (\E) quantify over Nat, because this would require checking an
    infinite number of cases. Note that TLC handles set membership like T \subseteq Nat for any finite set T.
---*)
