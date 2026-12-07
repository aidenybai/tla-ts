---- MODULE Eventually ----
EXTENDS Integers
VARIABLE count

Init == count = 0
Next == count < 3 /\ count' = count + 1
Spec == Init /\ [][Next]_count

Done == <>(count = 3)
====
