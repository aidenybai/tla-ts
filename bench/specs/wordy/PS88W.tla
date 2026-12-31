---- MODULE PS88W ----
EXTENDS Integers, Sequences
VARIABLES q, l, h, n
Init == q = [i \in 1..5 |-> 0] /\ l = 0 /\ h = {} /\ n = 0
Add == l < 5 /\ \E x \in 1..14 : q' = [q EXCEPT ![l + 1] = x] /\ l' = l + 1 /\ UNCHANGED <<h, n>>
Find == \E i \in 1..5 : i <= l /\ q[i] = i /\ i <= 4 /\ h' = {CHOOSE j \in 1..5 : j <= l /\ q[j] = j} /\ UNCHANGED <<q, l, n>>
Drop == l # 0 /\ q' = [i \in 1..5 |-> IF i < 5 THEN q[i + 1] ELSE 0] /\ l' = l - 1 /\ h' = {} /\ UNCHANGED n
Tick == n < 2 /\ l < 2 /\ n' = n + 1 /\ UNCHANGED <<q, l, h>>
Next == Add \/ Find \/ Drop \/ Tick
Spec == Init /\ [][Next]_<<q, l, h, n>>
Inv == \A i \in 1..5 : (i <= l /\ q[i] = i) => q[i] = i
====
