---- MODULE Causal ----
EXTENDS VectorClocks, TLC
Log == <<[node |-> "b", vc |-> [a |-> 1, b |-> 2]],
         [node |-> "a", vc |-> [a |-> 2, b |-> 2]],
         [node |-> "b", vc |-> [a |-> 1, b |-> 1]],
         [node |-> "a", vc |-> [a |-> 1]]>>
ASSUME PrintT(CausalOrder(Log, LAMBDA l : l.vc, LAMBDA l : l.node, LAMBDA vc : DOMAIN vc))
====
