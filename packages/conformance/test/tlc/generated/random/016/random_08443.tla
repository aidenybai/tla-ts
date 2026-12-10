(*---
description: Evaluates a random record expression, seed 262, number 8443.
ref: tlc2/tool/impl/Tool.java#evalImpl
features:
  - random-expression
flags:
  - expression
contexts:
  - assume
outcome: any
---*)
---- MODULE random_08443 ----
EXTENDS Integers, Sequences, FiniteSets, Bags, TLC
Test == PrintT([(CHOOSE r \in [a : {1}] : TRUE) EXCEPT !.a = @ + ((Cardinality(Nat) + (3 % -1)) + (CHOOSE b13068 \in {b13069 \in (SUBSET {1}) : FALSE} : (2147483647 = 3)))])
====

(*--- recorded
all:
  exit: 10
  transcript: |-
    2105:1 Evaluating assumption line 15, col 8 to line 15, col 11 of module random_08443 failed.
    2181:0 Attempted to compute cardinality of the value
    Nat
---*)
