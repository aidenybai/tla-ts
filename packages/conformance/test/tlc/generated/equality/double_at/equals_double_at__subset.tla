(*---
description: Compares double_at, a FcnRcdValue, with subset, a SubsetValue.
ref: tlc2/value/impl/FcnRcdValue.java#equals
features:
  - value-matrix
flags:
  - expression
contexts:
  - assume
outcome: any
---*)
---- MODULE equals_double_at__subset ----
EXTENDS Integers, Sequences, FiniteSets, Bags, TLC
Test == PrintT(((1 :> 2) @@ (2 :> 3)) = ((SUBSET {1, 2})))
====

(*--- recorded
all:
  exit: 10
  transcript: |-
    2105:1 Evaluating assumption line 15, col 8 to line 15, col 11 of module equals_double_at__subset failed.
    Attempted to check equality of the function <<2, 3>> with the value:
    {{}, {1}, {2}, {1, 2}}
---*)
