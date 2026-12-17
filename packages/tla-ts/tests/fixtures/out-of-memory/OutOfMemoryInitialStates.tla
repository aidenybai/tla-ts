---- MODULE OutOfMemoryInitialStates ----
EXTENDS Naturals
VARIABLE x
Init == x \in {0, 1}
Next == UNCHANGED x
Inv == [i \in 1 .. 134217729 |-> x] # <<>>
====
