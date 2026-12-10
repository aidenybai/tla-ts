(*---
description: subset_of applied to cross, a SetOfTuplesValue.
ref: tlc2/value/impl/SubsetValue.java
features:
  - value-matrix
flags:
  - expression
contexts:
  - assume
outcome: any
---*)
---- MODULE subset_of_cross ----
EXTENDS Integers, Sequences, FiniteSets, Bags, TLC
Test == PrintT(SUBSET ({1, 2} \X {3}))
====

(*--- recorded
all:
  exit: 0
  transcript: '| {{}, {<<1, 3>>}, {<<2, 3>>}, {<<1, 3>>, <<2, 3>>}}'
---*)
