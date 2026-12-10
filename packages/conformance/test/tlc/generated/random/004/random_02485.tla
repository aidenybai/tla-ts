(*---
description: Evaluates a random function expression, seed 262, number 2485.
ref: tlc2/tool/impl/Tool.java#evalImpl
features:
  - random-expression
flags:
  - expression
contexts:
  - assume
outcome: any
---*)
---- MODULE random_02485 ----
EXTENDS Integers, Sequences, FiniteSets, Bags, TLC
Test == PrintT([b3910 \in (([[a |-> 1] EXCEPT !.a = @ + 3]).a .. Head(Tail(<<1, 2>>))) |-> (((DOMAIN <<5, 6>>) % IF FALSE THEN FALSE ELSE b3910) * CASE ([a |-> 1, b |-> TRUE] = [a |-> 1]) -> ((1 :> 2))[b3910] [] OTHER -> SelectSeq(<<1, 2>>, LAMBDA e : e > 0))])
====

(*--- recorded
all:
  exit: 0
  transcript: '| <<>>'
---*)
