---- MODULE Bounds ----
EXTENDS Integers
Processes == 1..3
VARIABLES ready, copy

TypeOK == ready \in SUBSET (1..4) /\ ready \subseteq 1..4
Init == ready = {} /\ copy \in 1..1000
Next == \E process \in Processes : ready' = ready \cup {process} /\ UNCHANGED copy
====
