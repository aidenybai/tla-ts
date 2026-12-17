---- MODULE UnfingerprintedEnabled ----
EXTENDS Naturals
VARIABLES x, pc
xp == <<x, pc>>
Init == x = 0 /\ pc = 0
A == pc = 0 /\ pc' = 1 /\ x' = 1
B == pc = 1 /\ pc' = 2 /\ x' = "a"
C == pc = 2 /\ pc' = 0 /\ x' = 0
Next == A \/ B \/ C
Spec == Init /\ [][Next]_xp /\ WF_xp(B)
Never == <>(pc = 3)
====
