(*---
description: Evaluates a random bool expression, seed 262, number 5234.
ref: tlc2/tool/impl/Tool.java#evalImpl
features:
  - random-expression
flags:
  - expression
contexts:
  - assume
outcome: any
---*)
---- MODULE random_05234 ----
EXTENDS Integers, Sequences, FiniteSets, Bags, TLC
Test == PrintT((LET b8107 == IF (TRUE = [x \in 1..2 |-> x]) THEN ([a |-> 1, b |-> TRUE]).a ELSE (-1 % 0) IN ((UNION {2..1, {}}) \div CASE FALSE -> 2147483647 [] OTHER -> b8107) = CASE ((DOMAIN <<1>>) \subseteq (DOMAIN <<5, 6>>)) -> (LET b8108 == 3 IN b8108 - (CHOOSE b8109 \in (SUBSET {1}) : FALSE)) [] OTHER -> (IF <<5, 6>> THEN 3 ELSE 7 - Cardinality({1}))))
====

(*--- recorded
all:
  exit: 10
  transcript: |-
    2105:1 Evaluating assumption line 15, col 8 to line 15, col 11 of module random_05234 failed.
    Attempted to compare equality of boolean TRUE with non-boolean:
    <<1, 2>>
---*)
