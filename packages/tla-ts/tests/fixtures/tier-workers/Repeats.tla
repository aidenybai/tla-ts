---- MODULE Repeats ----
EXTENDS Naturals
VARIABLE x
Init == x = 0
Next == \/ x = 0 /\ x' \in 1..20000
        \/ x = 20000 /\ x' = 20001
        \/ /\ ~\E i \in 1..3000 : x * i = 0
           /\ \A i \in 1..(IF x = 20000 THEN 32 ELSE 2) : TRUE \/ TRUE
           /\ x' = x
Inv == x # 20001
====
