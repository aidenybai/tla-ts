(*---
description: subset_of applied to set_cap, a SetCapValue.
ref: tlc2/value/impl/SubsetValue.java
features:
  - value-matrix
flags:
  - expression
contexts:
  - assume
outcome: any
---*)
---- MODULE subset_of_set_cap ----
EXTENDS Integers, Sequences, FiniteSets, Bags, TLC
Test == PrintT(SUBSET ({1, 2} \cap {2, 3}))
====

(*--- recorded
all:
  exit: 0
  transcript: '| {{}, {2}}'
---*)
