(*---
description: cross of subset, a SubsetValue, and cross, a SetOfTuplesValue.
ref: tlc2/value/impl/SetOfTuplesValue.java
features:
  - value-matrix
flags:
  - expression
contexts:
  - assume
outcome: any
---*)
---- MODULE cross_subset__cross ----
EXTENDS Integers, Sequences, FiniteSets, Bags, TLC
Test == PrintT(((SUBSET {1, 2})) \X ({1, 2} \X {3}))
====

(*--- recorded
all:
  exit: 0
  transcript: |-
    | { <<{}, <<1, 3>>>>,
    |   <<{}, <<2, 3>>>>,
    |   <<{1}, <<1, 3>>>>,
    |   <<{1}, <<2, 3>>>>,
    |   <<{2}, <<1, 3>>>>,
    |   <<{2}, <<2, 3>>>>,
    |   <<{1, 2}, <<1, 3>>>>,
    |   <<{1, 2}, <<2, 3>>>> }
---*)
