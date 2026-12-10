---- MODULE InstancedProcesses ----
EXTENDS Naturals
VARIABLE t
M(k) == INSTANCE InstancedProcessesInner WITH c <- k
Init == t = 1
Next == \E p \in 1..3 : M(p)!Step
Spec == Init /\ [][Next]_t /\ \A p \in 1..3 : WF_t(M(p)!Step)
Visits == \A p \in 1..4 : []<>(M(p)!At)
====
