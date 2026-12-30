---- MODULE ContinueInvariantFailureThenIncomplete ----
EXTENDS Integers, Sequences

VARIABLES x, y

Init == x = 0 /\ y = 0

Draw == x < 2 /\ x' \in {1, 2, 3} /\ y' = 0

Forget == x' = 4

Next == Draw \/ Forget

Inv == x = 1 => x.f = 1
====
