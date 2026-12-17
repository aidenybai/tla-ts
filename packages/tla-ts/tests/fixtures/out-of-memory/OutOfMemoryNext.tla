---- MODULE OutOfMemoryNext ----
EXTENDS Naturals
VARIABLE x
Init == x = 0
Next == x' = [i \in 1 .. 134217729 |-> 1]
====
