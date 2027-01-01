---- MODULE B ----
EXTENDS Integers, FiniteSets
VARIABLES sent, x, y, z
Init == sent = {} /\ x = 0 /\ y = 0 /\ z = 0
Next == \/ x < 90 /\ x' = x + 1 /\ UNCHANGED <<sent, y, z>>
        \/ y < 60 /\ y' = y + 1 /\ UNCHANGED <<sent, x, z>>
        \/ z < (IF [from |-> 1, to |-> "all"] \in sent THEN 30 ELSE 60) /\ z' = z + 1 /\ UNCHANGED <<sent, x, y>>
        \/ x = 85 /\ y = z /\ y % 20 = 1 /\ sent' = sent \cup {[from |-> y, to |-> "all"]} /\ UNCHANGED <<x, y, z>>
        \/ UNCHANGED <<sent, x, y, z>>
Inv == ~([from |-> 1, to |-> "all"] \in sent /\ y = 40 /\ x = 88 /\ z = 20)
====