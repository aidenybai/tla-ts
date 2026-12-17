---- MODULE MappedInstanceInner ----
CONSTANT Procs
VARIABLE pc
Init == pc = [proc \in Procs |-> "ready"]
Next == \E proc \in Procs : pc[proc] = "ready" /\ pc' = [pc EXCEPT ![proc] = "done"]
Spec == Init /\ [][Next]_pc
====
