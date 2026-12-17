---- MODULE PrimedEnabled ----
EXTENDS Naturals
VARIABLE x

Inc == x < 3 /\ x' = x + 1

Init == x = 0

Next ==
  \/ x < 3 /\ x' = x + 1 /\ (ENABLED Inc)'
  \/ x = 2 /\ x' = 3
====
