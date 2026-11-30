---- MODULE OutOfMemoryInit ----
EXTENDS Naturals
VARIABLE x
Init == x = [i \in 1 .. 134217729 |-> 1]
Next == UNCHANGED x
====
