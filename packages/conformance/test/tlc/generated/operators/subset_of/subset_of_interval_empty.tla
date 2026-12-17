(*---
description: subset_of applied to interval_empty, a IntervalValue.
ref: tlc2/value/impl/SubsetValue.java
features:
  - value-matrix
flags:
  - expression
contexts:
  - assume
outcome: any
---*)
---- MODULE subset_of_interval_empty ----
EXTENDS Integers, Sequences, FiniteSets, Bags, TLC
Test == PrintT(SUBSET (3..1))
====

(*--- recorded
all:
  exit: 0
  transcript: '| {{}}'
---*)
