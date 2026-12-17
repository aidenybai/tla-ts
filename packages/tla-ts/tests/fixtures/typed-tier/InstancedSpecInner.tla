---- MODULE InstancedSpecInner ----
EXTENDS Naturals
CONSTANT Bound
VARIABLES count, limit
Init == count = 0 /\ limit \in 1..Bound
Next == count' = (count + 1) % (limit + 1) /\ UNCHANGED limit
Spec == Init /\ [][Next]_<<count, limit>>
====
