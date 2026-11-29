---- MODULE PairedFunctions ----
EXTENDS Naturals
CONSTANT Procs
VARIABLES level, calls
Levels == 0..2
Init == level = [proc \in Procs |-> 0] /\ calls = {}
CanServe[proc \in Procs, target \in Levels] == level[proc] = target
Waiting == [proc \in Procs, target \in Levels |-> <<proc, target>> \in calls]
Move(proc) ==
  /\ level[proc] < 2
  /\ level' = [level EXCEPT ![proc] = level[proc] + 1]
  /\ UNCHANGED calls
Call(proc, target) ==
  /\ ~Waiting[proc, target]
  /\ ~CanServe[proc, target]
  /\ calls' = calls \cup {<<proc, target>>}
  /\ UNCHANGED level
Serve(proc) ==
  \E target \in Levels :
    /\ CanServe[proc, target]
    /\ Waiting[proc, target]
    /\ calls' = calls \ {<<proc, target>>}
    /\ UNCHANGED level
Next == \E proc \in Procs : Move(proc) \/ Serve(proc) \/ \E target \in Levels : Call(proc, target)
Spec == Init /\ [][Next]_<<level, calls>>
Served == \A proc \in Procs : CanServe[proc, level[proc]]
====
