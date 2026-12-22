---- MODULE WarnedConstraint ----
EXTENDS Naturals, TLC
VARIABLES x, y
Init == x = 0 /\ y = 0
Next == y < 3 /\ y' = y + 1 /\ x' = x
Show == PrintT(y)
Warned == [<<1, 2>> EXCEPT ![5] = x] # <<x>>
====
