---- MODULE EnabledSubstitution ----
EXTENDS Naturals
VARIABLES count, done
Node == 1..2
Init == count = [node \in Node |-> 0] /\ done = FALSE
Step == \E node \in Node : count[node] < 2 /\ count' = [count EXCEPT ![node] = @ + 1] /\ UNCHANGED done
Finish == count = [node \in Node |-> 2] /\ ~done /\ done' = TRUE /\ UNCHANGED count
Spec == Init /\ [][Step \/ Finish]_<<count, done>> /\ WF_<<count, done>>(Step \/ Finish)
total == count[1] + count[2]
Abstract == INSTANCE EnabledSubstitutionInner WITH finished <- done
AbstractSpec == Abstract!Spec
====
