---- MODULE Components ----
EXTENDS UndirectedGraphs, TLC
G == [node |-> {1, 2, 3, 4}, edge |-> {{1, 2}, {3}, {2, 5}, {1, 2, 3}, {}}]
ASSUME PrintT(ConnectedComponents(G))
ASSUME PrintT(SimplePath(G))
ASSUME PrintT(<<AreConnectedIn(2, 1, G), AreConnectedIn(1, 3, G), AreConnectedIn(3, 3, G), AreConnectedIn(5, 5, G)>>)
====
