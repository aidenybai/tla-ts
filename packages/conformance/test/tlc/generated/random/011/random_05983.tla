(*---
description: Evaluates a random function expression, seed 262, number 5983.
ref: tlc2/tool/impl/Tool.java#evalImpl
features:
  - random-expression
flags:
  - expression
contexts:
  - assume
outcome: any
---*)
---- MODULE random_05983 ----
EXTENDS Integers, Sequences, FiniteSets, Bags, TLC
Test == PrintT([[b9217 \in ((Nat \cup {x \in 1..3 : x > 1}) \ (UNION {{x \in 1..3 : x > 1}, {}})) |-> ([[a |-> 1, b |-> TRUE] EXCEPT !.a = @ + 2] - (0 % 0))] EXCEPT ![(CHOOSE b9218 \in (DOMAIN ((1 :> 2) @@ (1 :> 2))) : (~(<<3, 1, 2>> = (1 :> 2))))] = CASE ((2147483647 - 7) = (3 * 2147483647)) -> (CHOOSE b9219 \in (2..1 \cup 2..1) : (Nat \subseteq {})) [] OTHER -> (CASE TRUE -> 7 [] OTHER -> (SUBSET {1}) - CASE FALSE -> 0 [] OTHER -> 0)])
====

(*--- recorded
all:
  exit: 10
  transcript: |-
    2105:1 Evaluating assumption line 15, col 8 to line 15, col 11 of module random_05983 failed.
    2169:0 The second argument of % should be a positive number, but instead it is:
    0
---*)
