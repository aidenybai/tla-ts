---- MODULE UnfingerprintedFairUnchanged ----
VARIABLE x
Init == x = 0
Next == x' = {} /\ UNCHANGED x
Spec == Init /\ [][Next]_x /\ WF_x(Next)
Prop == <>(x = 2)
====
