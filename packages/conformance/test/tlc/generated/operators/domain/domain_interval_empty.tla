(*---
description: domain applied to interval_empty, a IntervalValue.
ref: tlc2/tool/impl/Tool.java#OPCODE_domain
features:
  - value-matrix
flags:
  - expression
contexts:
  - assume
outcome: any
---*)
---- MODULE domain_interval_empty ----
EXTENDS Integers, Sequences, FiniteSets, Bags, TLC
Test == PrintT(DOMAIN (3..1))
====

(*--- recorded
all:
  exit: 10
  transcript: |-
    2105:1 Evaluating assumption line 15, col 8 to line 15, col 11 of module domain_interval_empty failed.
    Attempted to apply the operator DOMAIN to a non-function
    (a set of the form i..j)
    line 14, col 16 to line 14, col 28 of module domain_interval_empty
---*)
