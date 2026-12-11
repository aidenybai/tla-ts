---- MODULE UnfingerprintedTupleBound ----
VARIABLE x
Init == x = 0
Next == UNCHANGED x
Inv == \A y \in <<[a |-> {0, "a"}]>> : TRUE
====
