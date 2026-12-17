---- MODULE OutOfMemoryAssume ----
EXTENDS Naturals, Sequences
VARIABLE x
ASSUME Len([i \in 1 .. 134217729 |-> i]) > 0
Init == x = 0
Next == UNCHANGED x
====
