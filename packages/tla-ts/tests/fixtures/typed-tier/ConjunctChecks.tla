---- MODULE ConjunctChecks ----
EXTENDS Naturals
VARIABLES x, y
Init == x = 0 /\ y = 0
Next ==
  \/ x < 4 /\ x' = x + 1 /\ UNCHANGED y
  \/ y < 4 /\ y' = y + 1 /\ UNCHANGED x
Ranges == /\ x \in 0..4 /\ y \in 0..4
Invariant == /\ Ranges /\ x + y < 7
Constraint ==
  /\ x < 4 \/ y < 3
  /\ y < 4
====
