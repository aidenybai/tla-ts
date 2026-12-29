---- MODULE PickAlias ----
EXTENDS Naturals, TLC, TLCExt
VARIABLE x

Init == x = 0

Next == x' = x + 1

Small == x < 2

Traced == [x |-> x, picked |-> PickSuccessor(PrintT(<<"guard", x, x'>>) /\ FALSE)]
====
