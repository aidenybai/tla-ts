---- MODULE Constrained ----
EXTENDS Integers
VARIABLES x, y, copy

Init == x \in 0..1 /\ y = 0 /\ copy \in 1..300
Next == \/ x < 4 /\ x' = x + 1 /\ UNCHANGED <<y, copy>>
        \/ y < 3 /\ y' = y + 1 /\ UNCHANGED <<x, copy>>
        \/ x = 4 /\ y = 3 /\ UNCHANGED <<x, y, copy>>
Spec == Init /\ [][Next]_<<x, y, copy>> /\ WF_<<x, y, copy>>(Next)
IsNear == x + y < 4 /\ x # 0
IsMoved == <>(x > 0)
====
