(*---
description: Evaluates a random seq expression, seed 262, number 1077.
ref: tlc2/tool/impl/Tool.java#evalImpl
features:
  - random-expression
flags:
  - expression
contexts:
  - assume
outcome: any
---*)
---- MODULE random_01077 ----
EXTENDS Integers, Sequences, FiniteSets, Bags, TLC
Test == PrintT(SubSeq(Cardinality((DOMAIN ([x \in 1..2 |-> x] @@ [x \in 1..2 |-> x]))), (((UNION {{x \in 1..3 : x > 1}, 1..3}) % Cardinality(Nat)) * (([x \in Nat |-> x + 1])[3] * (2147483647 + 3))), IF ({b1717 : b1717 \in {}} = ({} \ {1})) THEN ((2147483647 % 2) % Len(<<1, 2>>)) ELSE Len(Append(<<>>, -1))))
====

(*--- recorded
all:
  exit: 10
  transcript: |-
    2105:1 Evaluating assumption line 15, col 8 to line 15, col 11 of module random_01077 failed.
    2181:0 Attempted to compute cardinality of the value
    Nat
---*)
