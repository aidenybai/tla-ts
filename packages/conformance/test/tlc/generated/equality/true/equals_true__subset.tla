(*---
description: Compares true, a BoolValue, with subset, a SubsetValue.
ref: tlc2/value/impl/BoolValue.java#equals
features:
  - value-matrix
flags:
  - expression
contexts:
  - assume
outcome: any
---*)
---- MODULE equals_true__subset ----
EXTENDS Integers, Sequences, FiniteSets, Bags, TLC
Test == PrintT((TRUE) = ((SUBSET {1, 2})))
====

(*--- recorded
all:
  exit: 10
  transcript: |-
    2105:1 Evaluating assumption line 15, col 8 to line 15, col 11 of module equals_true__subset failed.
    Attempted to compare equality of boolean TRUE with non-boolean:
    {{}, {1}, {2}, {1, 2}}
---*)
