(*---
description: Evaluates a random seq expression, seed 262, number 9217.
ref: tlc2/tool/impl/Tool.java#evalImpl
features:
  - random-expression
flags:
  - expression
contexts:
  - assume
outcome: any
---*)
---- MODULE random_09217 ----
EXTENDS Integers, Sequences, FiniteSets, Bags, TLC
Test == PrintT((SubSeq(({TRUE, 3} \subseteq ({2, 1, 3} \cap {1})), CASE (\A b14304 \in Nat : FALSE) -> (CHOOSE b14305 \in 1..3 : <<5, 6>>) [] OTHER -> ((SUBSET {1}) % 2), IF (TRUE => FALSE) THEN (CHOOSE b14306 \in 1..3 : TRUE) ELSE (CHOOSE b14307 \in 1..3 : TRUE)) \o <<((2 \div 1) - ((1 :> 2))[2]), ((0 - 2147483647) + (<<5, 6>>)[0])>>))
====

(*--- recorded
all:
  exit: 10
  transcript: |-
    2105:1 Evaluating assumption line 15, col 8 to line 15, col 11 of module random_09217 failed.
    Attempted to compare integer 3 with non-integer:
    TRUE
---*)
