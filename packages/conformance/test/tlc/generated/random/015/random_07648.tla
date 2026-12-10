(*---
description: Evaluates a random seq expression, seed 262, number 7648.
ref: tlc2/tool/impl/Tool.java#evalImpl
features:
  - random-expression
flags:
  - expression
contexts:
  - assume
outcome: any
---*)
---- MODULE random_07648 ----
EXTENDS Integers, Sequences, FiniteSets, Bags, TLC
Test == PrintT(SubSeq((SubSeq((<<3, 1, 2>> \o <<3, 1, 2>>), ([x \in Nat |-> x + 1])[2], CASE FALSE -> 2147483647 [] OTHER -> 2) \o (SortSeq(<<1>>, LAMBDA p, q : p < q) \o SortSeq(<<1, 2>>, LAMBDA p, q : p < q))), IF ((7 % 2147483647) \subseteq ({1} \ 1..3)) THEN IF (\A b11772 \in {1} : FALSE) THEN (7 \div 3) ELSE (1 * 7) ELSE (((SUBSET {1}) * 2147483647) \div ([a |-> 1]).a), Head(Append(<<-1, 2147483647>>, (CHOOSE b11773 \in {2, 1, 3} : TRUE)))))
====

(*--- recorded
all:
  exit: 10
  transcript: |-
    2105:1 Evaluating assumption line 15, col 8 to line 15, col 11 of module random_07648 failed.
    Attempted to evaluate an expression of form S \subseteq T, but S was not enumerable.
    line 14, col 218 to line 14, col 256 of module random_07648
---*)
