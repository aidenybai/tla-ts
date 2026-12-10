(*---
description: colon_greater of union, a UnionValue, and int_minimum, a IntValue.
ref: tlc2/module/TLC.java#MakeFcn
features:
  - value-matrix
flags:
  - expression
contexts:
  - assume
outcome: any
---*)
---- MODULE colon_greater_union__int_minimum ----
EXTENDS Integers, Sequences, FiniteSets, Bags, TLC
Test == PrintT(((UNION {{1}, {2}})) :> ((-2147483647 - 1)))
====

(*--- recorded
all:
  exit: 0
  transcript: '| ({1, 2} :> -2147483648)'
---*)
