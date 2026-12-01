(*---
description: Evaluates a random seq expression, seed 262, number 8153.
ref: tlc2/tool/impl/Tool.java#evalImpl
features:
  - random-expression
flags:
  - expression
contexts:
  - assume
outcome: any
---*)
---- MODULE random_08153 ----
EXTENDS Integers, Sequences, FiniteSets, Bags, TLC
Test == PrintT(SubSeq([SubSeq(SubSeq(<<3, 1, 2>>, (SUBSET {1}), 2147483647), ((SUBSET {1}) - 1), Head(<<>>)) EXCEPT ![1] = ((TRUE + 2147483647) + Cardinality({}))], Cardinality((UNION {(CHOOSE r \in [a : {1, 2} \ {1}] : TRUE), (2147483647 .. 2)})), CASE (\E b12609 \in {-1 : b12610 \in {}} : ([a |-> 1] /\ FALSE)) -> (IF TRUE THEN 2 ELSE 2 \div Len(<<3, 1, 2>>)) [] OTHER -> LET b12611 == Len(<<1>>) IN Head(<<>>)))
====

(*--- recorded
all:
  exit: 10
  transcript: |-
    2105:1 Evaluating assumption line 15, col 8 to line 15, col 11 of module random_08153 failed.
    2169:0 The second argument of SubSeq should be a natural number, but instead it is:
    {{}, {1}}
---*)
