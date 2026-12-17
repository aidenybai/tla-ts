---- MODULE PrimedEnabledDef ----
EXTENDS Naturals
VARIABLE x

Inc == x < 3 /\ x' = x + 1

CanInc == ENABLED Inc

Init == x = 0

Next ==
  \/ x < 3 /\ x' = x + 1 /\ CanInc'
  \/ x = 2 /\ x' = 3
====
