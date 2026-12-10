---- MODULE SwappedValues ----
EXTENDS Naturals
VARIABLES active, count, token
Init == active = [node \in 0..2 |-> FALSE] /\ count = 0 /\ token = 1
Next == active' = [active EXCEPT ![0] = TRUE] /\ count' = count /\ token' = 0
====
