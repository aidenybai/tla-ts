---- MODULE Intervals ----
EXTENDS Integers, Sequences
VARIABLES x, y
Init == x = 0 /\ y = [i \in 3..1 |-> i]
Next == x < 2 /\ x' = x + 1 /\ y' = [i \in 0..2 |-> i + x]
Inv == x < 2
====
