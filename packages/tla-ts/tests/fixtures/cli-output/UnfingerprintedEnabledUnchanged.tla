---- MODULE UnfingerprintedEnabledUnchanged ----
VARIABLE x
Init == x = 0
A == x' = {} /\ UNCHANGED x
Next == UNCHANGED x
Inv == ~ENABLED A
====
