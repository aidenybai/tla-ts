---- MODULE PS88 ----
EXTENDS Integers, Sequences
VARIABLES q, h, n, r
Recs == {<<"x", g, k>> : g \in 7..8, k \in 1..4} \cup {<<"y", g, k>> : g \in 7..8, k \in 1..3}
Init == q = <<>> /\ h = {} /\ n = 0 /\ r = [a |-> 0, b |-> 0]
Add == Len(q) < 5 /\ \E x \in Recs : q' = Append(q, x) /\ UNCHANGED <<h, n, r>>
Find == /\ (\E i \in DOMAIN q : q[i][1] = "x" /\ q[i][2] = 7 /\ q[i][3] = i) /\ h' = {CHOOSE i \in DOMAIN q : q[i][1] = "x" /\ q[i][2] = 7 /\ q[i][3] = i} /\ UNCHANGED <<q, n, r>>
Drop == q # <<>> /\ q' = Tail(q) /\ h' = {} /\ UNCHANGED <<n, r>>
Tick == n < 2 /\ Len(q) < 2 /\ n' = n + 1 /\ UNCHANGED <<q, h, r>>
Mix == FALSE /\ UNCHANGED <<q, h, n, r>>
Next == Add \/ Find \/ Drop \/ Tick \/ Mix
Spec == Init /\ [][Next]_<<q, h, n, r>>
Inv == \A i \in DOMAIN q : (q[i][1] = "x" /\ q[i][2] = 7 /\ q[i][3] = i) => q[i][3] = i
====
