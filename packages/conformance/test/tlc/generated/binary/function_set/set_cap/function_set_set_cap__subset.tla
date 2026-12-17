(*---
description: function_set of set_cap, a SetCapValue, and subset, a SubsetValue.
ref: tlc2/value/impl/SetOfFcnsValue.java
features:
  - value-matrix
flags:
  - expression
contexts:
  - assume
outcome: any
---*)
---- MODULE function_set_set_cap__subset ----
EXTENDS Integers, Sequences, FiniteSets, Bags, TLC
Test == PrintT([({1, 2} \cap {2, 3}) -> ((SUBSET {1, 2}))])
====

(*--- recorded
all:
  exit: 0
  transcript: '| {(2 :> {}), (2 :> {1}), (2 :> {2}), (2 :> {1, 2})}'
---*)
