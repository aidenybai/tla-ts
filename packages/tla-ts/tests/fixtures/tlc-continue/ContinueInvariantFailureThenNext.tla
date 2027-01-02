---- MODULE ContinueInvariantFailureThenNext ----
EXTENDS Integers, Sequences

VARIABLES x, y

Init == x = 0 /\ y = 0

Draw == x < 2 /\ x' \in {1, 2, 3} /\ y' = 0

Fail == y' = 0 /\ x' = Head(<<>>)

Next == Draw \/ Fail

Inv == x = 1 => x.f = 1
====
