(*---
description: record_set of subset, a SubsetValue, and set_of_functions, a SetOfFcnsValue.
ref: tlc2/value/impl/SetOfRcdsValue.java
features:
  - value-matrix
flags:
  - expression
contexts:
  - assume
outcome: any
---*)
---- MODULE record_set_subset__set_of_functions ----
EXTENDS Integers, Sequences, FiniteSets, Bags, TLC
Test == PrintT([f : ((SUBSET {1, 2})), g : ([{1} -> {2, 3}])])
====

(*--- recorded
all:
  exit: 0
  transcript: |-
    | { [f |-> {}, g |-> <<2>>],
    |   [f |-> {}, g |-> <<3>>],
    |   [f |-> {1}, g |-> <<2>>],
    |   [f |-> {1}, g |-> <<3>>],
    |   [f |-> {2}, g |-> <<2>>],
    |   [f |-> {2}, g |-> <<3>>],
    |   [f |-> {1, 2}, g |-> <<2>>],
    |   [f |-> {1, 2}, g |-> <<3>>] }
---*)
