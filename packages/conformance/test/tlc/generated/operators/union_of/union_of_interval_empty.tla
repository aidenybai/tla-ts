(*---
description: union_of applied to interval_empty, a IntervalValue.
ref: tlc2/value/impl/UnionValue.java
features:
  - value-matrix
flags:
  - expression
contexts:
  - assume
outcome: any
---*)
---- MODULE union_of_interval_empty ----
EXTENDS Integers, Sequences, FiniteSets, Bags, TLC
Test == PrintT(UNION (3..1))
====

(*--- recorded
all:
  exit: 0
  transcript: '| {}'
---*)
