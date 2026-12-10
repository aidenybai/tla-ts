(*---
description: Evaluates a random set expression, seed 262, number 7299.
ref: tlc2/tool/impl/Tool.java#evalImpl
features:
  - random-expression
flags:
  - expression
contexts:
  - assume
outcome: any
---*)
---- MODULE random_07299 ----
EXTENDS Integers, Sequences, FiniteSets, Bags, TLC
Test == PrintT(((UNION {{(CHOOSE b11245 \in {} : FALSE) : b11244 \in ({2, 1, 3} \ {})}, ((-1 * 2147483647) .. (CHOOSE b11246 \in 2..1 : TRUE))}) \cup (UNION {(UNION {({} \cup {1}), {2 : b11247 \in {}}}), {b11248 \in {7 : b11249 \in 2..1} : (TRUE => TRUE)}})))
====

(*--- recorded
all:
  exit: 10
  transcript: |-
    2105:1 Evaluating assumption line 15, col 8 to line 15, col 11 of module random_07299 failed.
    Attempted to compute the value of an expression of form
    CHOOSE x \in S: P, but no element of S satisfied P.
    line 14, col 27 to line 14, col 54 of module random_07299
---*)
