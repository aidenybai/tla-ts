(*---
description: Evaluates a random int expression, seed 262, number 2488.
ref: tlc2/tool/impl/Tool.java#evalImpl
features:
  - random-expression
flags:
  - expression
contexts:
  - assume
outcome: any
---*)
---- MODULE random_02488 ----
EXTENDS Integers, Sequences, FiniteSets, Bags, TLC
Test == PrintT(IF (SubSeq(SelectSeq(<<3, 1, 2>>, LAMBDA e : e > 0), Cardinality({x \in 1..3 : x > 1}), LET b3914 == 3 IN 1) < (CHOOSE b3915 \in ({x \in 1..3 : x > 1} \cap {}) : (2147483647 < 0))) THEN (((DOMAIN <<5, 6>>) % IF (SUBSET {1}) THEN 2 ELSE 7) + ((UNION {{1}, {1, 2}}) % ([a |-> 1]).a)) ELSE ((CHOOSE b3916 \in {b3917 : b3917 \in 1..3} : (<<>> = [x \in 1..2 |-> x])) - (CASE TRUE -> 3 [] OTHER -> 1 * (7 + -1))))
====

(*--- recorded
all:
  exit: 10
  transcript: |-
    2105:1 Evaluating assumption line 15, col 8 to line 15, col 11 of module random_02488 failed.
    Attempted to compute the value of an expression of form
    CHOOSE x \in S: P, but no element of S satisfied P.
    line 14, col 128 to line 14, col 193 of module random_02488
---*)
