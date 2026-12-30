---- MODULE Tally ----
EXTENDS Naturals
CONSTANT limit
VARIABLE count
Below == count < limit
Step == Below /\ count' = count + 1
====
