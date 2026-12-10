(*---
description: cup of set_cap, a SetCapValue, and union, a UnionValue.
ref: tlc2/value/impl/SetCupValue.java
features:
  - value-matrix
flags:
  - expression
contexts:
  - assume
outcome: any
---*)
---- MODULE cup_set_cap__union ----
EXTENDS Integers, Sequences, FiniteSets, Bags, TLC
Test == PrintT(({1, 2} \cap {2, 3}) \cup ((UNION {{1}, {2}})))
====

(*--- recorded
all:
  exit: 0
  transcript: '| {1, 2}'
---*)
