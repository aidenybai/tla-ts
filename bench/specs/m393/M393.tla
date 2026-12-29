---- MODULE M393 ----
EXTENDS Integers, Sequences, FiniteSets, TLC
CONSTANTS P, None
VARIABLES both, fsets, hid
Seen == <<both, fsets>>
Perms == Permutations(P)
Init == both = [k \in P \cup {0, 1} |-> None] /\ fsets = [p \in P |-> {}] /\ hid = 0
Both0(p, q) == both[p] = None /\ both' = [both EXCEPT ![p] = 0, ![0] = p] /\ UNCHANGED <<fsets>> /\ hid' = IF hid = p THEN 0 ELSE p
Both1(p, q) == both[0] = p /\ both' = [both EXCEPT ![1] = both[p], ![p] = q] /\ UNCHANGED <<fsets>> /\ hid' = IF hid = p THEN 0 ELSE p
Both2(p, q) == (\A z \in P : Cardinality(fsets[z]) < 2) /\ both[1] # None /\ both' = [k \in P \cup {0, 1} |-> None] /\ UNCHANGED <<fsets>> /\ hid' = IF hid = p THEN 0 ELSE p
Fsets0(p, q) == p \notin fsets[p] /\ fsets' = [fsets EXCEPT ![p] = @ \cup {q}] /\ UNCHANGED <<both>> /\ hid' = IF hid = p THEN 0 ELSE p
Fsets1(p, q) == (\A z \in P : Cardinality(fsets[z]) < 2) /\ Cardinality(fsets[p]) = 1 /\ fsets' = [fsets EXCEPT ![p] = @ \cup {0}] /\ UNCHANGED <<both>> /\ hid' = IF hid = p THEN 0 ELSE p
Fsets2(p, q) == 0 \in fsets[p] /\ fsets' = [fsets EXCEPT ![p] = {}] /\ UNCHANGED <<both>> /\ hid' = 1 - (IF hid = 0 THEN 0 ELSE 1)
Next == \E p, q \in P : Both0(p, q) \/ Both1(p, q) \/ Both2(p, q) \/ Fsets0(p, q) \/ Fsets1(p, q) \/ Fsets2(p, q)
====
