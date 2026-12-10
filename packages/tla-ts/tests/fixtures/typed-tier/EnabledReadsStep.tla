---- MODULE EnabledReadsStep ----
EXTENDS Naturals
VARIABLES x, y

Init == x = 0 /\ y = 0

Next ==
  /\ x < 2
  /\ x' = x + 1
  /\ LET next == x' IN ENABLED (y' = next) /\ y' = next
====
