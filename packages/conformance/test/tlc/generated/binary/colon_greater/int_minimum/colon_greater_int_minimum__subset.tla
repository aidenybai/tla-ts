(*---
description: colon_greater of int_minimum, a IntValue, and subset, a SubsetValue.
ref: tlc2/module/TLC.java#MakeFcn
features:
  - value-matrix
flags:
  - expression
contexts:
  - assume
outcome: any
---*)
---- MODULE colon_greater_int_minimum__subset ----
EXTENDS Integers, Sequences, FiniteSets, Bags, TLC
Test == PrintT(((-2147483647 - 1)) :> ((SUBSET {1, 2})))
====

(*--- recorded
all:
  exit: 0
  transcript: '| (-2147483648 :> {{}, {1}, {2}, {1, 2}})'
---*)
