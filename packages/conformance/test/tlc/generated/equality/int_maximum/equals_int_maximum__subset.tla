(*---
description: Compares int_maximum, a IntValue, with subset, a SubsetValue.
ref: tlc2/value/impl/IntValue.java#equals
features:
  - value-matrix
flags:
  - expression
contexts:
  - assume
outcome: any
---*)
---- MODULE equals_int_maximum__subset ----
EXTENDS Integers, Sequences, FiniteSets, Bags, TLC
Test == PrintT((2147483647) = ((SUBSET {1, 2})))
====

(*--- recorded
all:
  exit: 10
  transcript: |-
    2105:1 Evaluating assumption line 15, col 8 to line 15, col 11 of module equals_int_maximum__subset failed.
    Attempted to check equality of integer 2147483647 with non-integer:
    {{}, {1}, {2}, {1, 2}}
---*)
