---- MODULE LG12S ----
EXTENDS Integers, FiniteSets, Sequences
VARIABLES c0, c1, s, e
Init == c0 = 0 /\ c1 = 0 /\ s = {} /\ e = 0
Next == (c0 < 200 /\ c0' = c0 + 1 /\ UNCHANGED <<c1, s, e>>)
     \/ (c1 < 300 /\ c1' = c1 + 1 /\ UNCHANGED <<c0, s, e>>)
     \/ (c0 = 120 /\ c1 % 11 = 1 /\ Cardinality(s) < 2 /\ s' = s \cup {<<c0, "t", c1>>} /\ UNCHANGED <<c0, c1, e>>)
     \/ (c0 > 120 /\ c1 = 200 /\ e = 0 /\ e' = 1 /\ UNCHANGED <<c0, c1, s>>)
     \/ (UNCHANGED <<c0, c1, s, e>>)
Inv == Cardinality(s) <= 5
====
