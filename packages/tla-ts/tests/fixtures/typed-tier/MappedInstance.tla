---- MODULE MappedInstance ----
EXTENDS Naturals
CONSTANT Procs
VARIABLE step
Init == step = [proc \in Procs |-> 0]
Next == \E proc \in Procs : step[proc] < 3 /\ step' = [step EXCEPT ![proc] = step[proc] + 1]
Spec == Init /\ [][Next]_step
Phase(proc) == IF step[proc] < 2 THEN "ready" ELSE "done"
Mapped == INSTANCE MappedInstanceInner WITH pc <- [proc \in Procs |-> Phase(proc)]
Refines == Mapped!Spec
====
