---- MODULE InstancedProcessesInner ----
EXTENDS Naturals
CONSTANT c
VARIABLE t
At == t = c
Step == t = c /\ t' = (t % 3) + 1
====
