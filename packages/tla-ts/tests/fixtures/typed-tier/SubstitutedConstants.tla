---- MODULE SubstitutedConstants ----
EXTENDS Integers
VARIABLES clock, inTransit
vars == <<clock, inTransit>>
Nodes == 1..2
Boxes == [content : Nodes, age : Int]
Channel == INSTANCE SubstitutedConstantsInner WITH Proc <- Nodes
Init == clock = [node \in Nodes |-> 0] /\ inTransit = {}
Send == \E node \in Nodes : clock[node] < 2 /\ clock' = [clock EXCEPT ![node] = @ + 1] /\ inTransit' = inTransit \cup {[content |-> node, age |-> clock[node]]}
Deliver == \E box \in inTransit : inTransit' = inTransit \ {box} /\ UNCHANGED clock
Delayed == \A node \in Nodes : clock'[node] = 2 => \A box \in inTransit' : \/ box.content # node \/ (box.content = node /\ box.age < 1)
Next == (Send \/ Deliver) /\ Delayed
Spec == Init /\ [][Next]_vars /\ WF_vars((Send \/ Deliver) /\ Delayed)
TypeOK == Channel!TypeOK
Drained == <>(inTransit = {})
====
