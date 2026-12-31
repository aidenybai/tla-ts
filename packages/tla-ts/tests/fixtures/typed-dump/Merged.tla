---- MODULE Merged ----
EXTENDS Integers, Sequences, FiniteSets, TLC
CONSTANT Nodes
VARIABLES nest, line
Swaps == Permutations(Nodes)

Init == nest = {} /\ line = <<>>
Pair(node, other) == Cardinality(nest) < 2 /\ nest' = nest \cup {{node, other}} /\ UNCHANGED line
Mark(node) == {node} \in nest /\ nest' = (nest \ {{node}}) \cup {{1}} /\ UNCHANGED line
Join(node) == Len(line) < 3 /\ line' = Append(line, node) /\ UNCHANGED nest
Leave == {1} \notin nest /\ line # <<>> /\ line' = Tail(line) /\ UNCHANGED nest
Next == Leave \/ \E node, other \in Nodes : Pair(node, other) \/ Mark(node) \/ Join(node)
Repeat == nest = {} /\ Len(line) = 1 /\ \E step \in 1..10000 : UNCHANGED <<nest, line>>
Spec == Init /\ [][Next \/ Repeat]_<<nest, line>> /\ WF_<<nest, line>>(Next)
IsShort == []<>(Len(line) < 3)
====
