(*---
description: A function over 4..1073741824 applied outside its domain prints in its lazy form, because FcnLambdaValue#toString swallows the OutOfMemoryError from expanding it.
ref: tlc2/value/impl/FcnLambdaValue.java#toString
outcome: evaluation-failure
config: |
  INIT Init
  NEXT Next
---*)
---- MODULE error_apply_huge_function ----
EXTENDS Integers
VARIABLE x
Init == x = ([i \in 4 .. 1073741824 |-> 1])[-32]
Next == UNCHANGED x
====

(*--- recorded
all:
  exit: 75
  transcript: |-
    1000:1 In applying the function
    [i \in 4..1073741824 |-> <expression 1>],
    the first argument is:
    -32
    which is not in its domain.
    2103:1 The error occurred when TLC was evaluating the nested
    expressions at the following positions:
    0. Line 12, column 9 to line 12, column 48 in error_apply_huge_function
    1. Line 12, column 13 to line 12, column 48 in error_apply_huge_function
    2199:0 0 states generated, 0 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 0.
---*)
