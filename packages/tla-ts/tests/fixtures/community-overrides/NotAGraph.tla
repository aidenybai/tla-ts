---- MODULE NotAGraph ----
EXTENDS UndirectedGraphs, TLC
ASSUME PrintT(AreConnectedIn(1, 2, [node |-> 1, edge |-> {}]))
====
