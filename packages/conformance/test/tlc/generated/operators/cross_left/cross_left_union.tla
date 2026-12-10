(*---
description: cross_left applied to union, a UnionValue.
ref: tlc2/value/impl/SetOfTuplesValue.java
features:
  - value-matrix
flags:
  - expression
contexts:
  - assume
outcome: any
---*)
---- MODULE cross_left_union ----
EXTENDS Integers, Sequences, FiniteSets, Bags, TLC
Test == PrintT((UNION {{1}, {2}}) \X {9})
====

(*--- recorded
all:
  exit: 0
  transcript: '| {<<1, 9>>, <<2, 9>>}'
---*)
