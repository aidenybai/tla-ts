(*---
description: cup of union, a UnionValue, and set_cap, a SetCapValue.
ref: tlc2/value/impl/SetCupValue.java
features:
  - value-matrix
flags:
  - expression
contexts:
  - assume
outcome: any
---*)
---- MODULE cup_union__set_cap ----
EXTENDS Integers, Sequences, FiniteSets, Bags, TLC
Test == PrintT(((UNION {{1}, {2}})) \cup ({1, 2} \cap {2, 3}))
====

(*--- recorded
all:
  exit: 0
  transcript: '| {1, 2}'
---*)
