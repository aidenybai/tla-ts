(*---
description: Asks whether set_map is in subset, a SubsetValue.
ref: tlc2/value/impl/SubsetValue.java#member
features:
  - value-matrix
flags:
  - expression
contexts:
  - assume
outcome: any
---*)
---- MODULE in_subset__set_map ----
EXTENDS Integers, Sequences, FiniteSets, Bags, TLC
Test == PrintT(({x + 1 : x \in 1..2}) \in ((SUBSET {1, 2})))
====

(*--- recorded
all:
  exit: 0
  transcript: '| FALSE'
---*)
