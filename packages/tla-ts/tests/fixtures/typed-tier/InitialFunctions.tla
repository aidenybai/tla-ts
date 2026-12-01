---- MODULE InitialFunctions ----
EXTENDS Naturals
CONSTANT Node
VARIABLES count, turn, word
Init ==
  /\ count \in [Node -> 0..2]
  /\ turn \in Node
  /\ word \in [1..2 -> [kind : {"x", "y"}, on : BOOLEAN]]
  /\ count[turn] > 0
Next ==
  /\ count[turn] > 0
  /\ count' = [count EXCEPT ![turn] = @ - 1]
  /\ turn' \in Node
  /\ UNCHANGED word
====
