---- MODULE FairDisjuncts ----
EXTENDS Naturals
VARIABLES pc, count

Proc == 1..3

Init == pc = [p \in Proc |-> "idle"] /\ count = 0

Start(p) == pc[p] = "idle" /\ pc' = [pc EXCEPT ![p] = "busy"] /\ UNCHANGED count

Finish(p) == pc[p] = "busy" /\ pc' = [pc EXCEPT ![p] = "done"] /\ count' = count + 1

Crash(p) == pc[p] = "idle" /\ pc' = [pc EXCEPT ![p] = "crashed"] /\ UNCHANGED count

Next == \E p \in Proc : \/ Start(p) \/ Finish(p) \/ Crash(p) \/ UNCHANGED <<pc, count>>

Spec == Init /\ [][Next]_<<pc, count>> /\ WF_<<pc, count>>(\E p \in Proc : \/ Start(p) \/ Finish(p))

Settled == <>(\A p \in Proc : pc[p] \in {"done", "crashed"})

AllDone == <>(count = 3)
====
