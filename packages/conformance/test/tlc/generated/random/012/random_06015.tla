(*---
description: Evaluates a random function expression, seed 262, number 6015.
ref: tlc2/tool/impl/Tool.java#evalImpl
features:
  - random-expression
flags:
  - expression
contexts:
  - assume
outcome: any
---*)
---- MODULE random_06015 ----
EXTENDS Integers, Sequences, FiniteSets, Bags, TLC
Test == PrintT([b9262 \in (((2..1 \ 1..3) \cup (DOMAIN <<5, 6>>)) \cup {([a |-> 1, b |-> TRUE]).a : b9263 \in {7 : b9264 \in {}}}) |-> ((UNION {(Nat \ {}), {b9265 \in Nat : FALSE}}) - IF ([a |-> 1] <=> TRUE) THEN (CHOOSE b9266 \in {} : FALSE) ELSE (7 \div (1 :> 2)))])
====

(*--- recorded
all:
  exit: 10
  transcript: |-
    2105:1 Evaluating assumption line 15, col 8 to line 15, col 11 of module random_06015 failed.
    Attempted to evaluate an expression of form P <=> Q when P or Q was not a boolean.
    line 14, col 189 to line 14, col 206 of module random_06015
---*)
