---- MODULE Unfair ----
EXTENDS Integers
VARIABLES x, y, copy

Init == x \in 0..1 /\ y = 0 /\ copy \in 1..100
Step == \/ x < 4 /\ x' = x + 1 /\ UNCHANGED <<y, copy>>
        \/ y < 3 /\ y' = y + 1 /\ UNCHANGED <<x, copy>>
        \/ x = 4 /\ y = 3 /\ UNCHANGED <<x, y, copy>>
Repeat == x = 1 /\ y = 1 /\ copy = 50 /\ \E step \in 1..10000 : UNCHANGED <<x, y, copy>>
Next == Step \/ Repeat
IsSmall == x + y < 5
IsBack == []<>(x = 0)
====
