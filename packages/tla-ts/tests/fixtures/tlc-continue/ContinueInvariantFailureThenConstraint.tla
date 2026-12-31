---- MODULE ContinueInvariantFailureThenConstraint ----
EXTENDS Integers, Sequences

VARIABLES x, y

Init == x = 0 /\ y = 0

Next == x < 2 /\ x' \in {1, 2, 3} /\ y' = 0

Inv == x = 1 => x.f = 1

Bound == x = 3 => Head(<<>>) = 1
====
