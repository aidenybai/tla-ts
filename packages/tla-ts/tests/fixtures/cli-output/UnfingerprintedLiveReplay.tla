---- MODULE UnfingerprintedLiveReplay ----
EXTENDS Integers, Sequences, FiniteSets, TLC
VARIABLES n, a, b, c
vars == <<n, a, b, c>>
Init == n = 0 /\ a = [q |-> {1}, p |-> 2] /\ b = {1, 2} /\ c = "a"
A1 == \E i \in 0..2, j \in {0, 2} : n < 4 /\ n' = n + 1 /\ b' = (b \cap 0..1) /\ UNCHANGED <<a, c>>
A2 == \E i \in 0..2, j \in {0, 2} : n < 4 /\ n' = n + 1 /\ a' = [a EXCEPT !.q = (IF Cardinality(a.q) > 1 THEN {} ELSE a.q \cup {(Cardinality(b)) % 3})] /\ c' = (IF c = "a" THEN "b" ELSE "a") /\ UNCHANGED <<b>>
A3 == \E i \in 0..2, j \in {0, 2} : n < 4 /\ n' = n + 1 /\ a' = (IF n = 1 THEN [a EXCEPT !.q = <<>>] ELSE [a EXCEPT !.p = (Cardinality(b)) % 4]) /\ b' = {(k + 1) % 6 : k \in b} /\ UNCHANGED <<c>>
Next == A1 \/ A2 \/ A3
Spec == Init /\ [][Next]_vars /\ SF_n(Next)
Prop1 == ((n = 0) ~> (n > 0))
Prop2 == []<>(n > 2)
====
