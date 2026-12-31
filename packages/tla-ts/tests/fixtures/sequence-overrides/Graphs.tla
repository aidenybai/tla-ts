------------------------------- MODULE Graphs --------------------------------
(****************************************************************************)
(* Representation of (directed) graphs in TLA+.                             *)
(* A graph is represented as a record with two fields:                      *)
(* - node holds the set of nodes of the graph,                              *)
(* - edge holds the set of edges, represented as pairs of nodes.            *)
(* The definitions of the operators SimplePath, AreConnectedIn, and         *)
(* IsStronglyConnected are overridden by TLC with methods defined in        *)
(* tlc2/overrides/Graphs.java.                                              *)
(****************************************************************************)

EXTENDS Naturals, Sequences, FiniteSets

(* TLAPM does not play well with LOCAL INSTANCE. 
   Reinstate the following when that issue is fixed.
LOCAL INSTANCE Naturals
LOCAL INSTANCE Sequences
LOCAL INSTANCE FiniteSets
LOCAL INSTANCE SequencesExt
LOCAL INSTANCE Relation
*)

(***************************************************************************)
IsDirectedGraph(G) ==
   /\ G = [node |-> G.node, edge |-> G.edge]
   /\ G.edge \subseteq (G.node \X G.node)

DirectedSubgraph(G) ==    
  {H \in [node : SUBSET G.node, edge : SUBSET (G.node \X G.node)] :
     IsDirectedGraph(H) /\ H.edge \subseteq G.edge}

Transpose(G) ==
    \* https://en.wikipedia.org/wiki/Transpose_graph
    [ edge |-> { <<e[2], e[1]>> : e \in G.edge }, 
      node |-> G.node] 

-----------------------------------------------------------------------------
(***************************************************************************)
(* An undirected graph can be represented as a directed graph with a       *)
(* symmetric edge relation. However, see alternative definitions of        *)
(* undirected graphs in module UndirectedGraphs.                           *)
(***************************************************************************)
IsUndirectedGraph(G) ==
   /\ IsDirectedGraph(G)
   /\ \A e \in G.edge : <<e[2], e[1]>> \in G.edge

UndirectedSubgraph(G) == {H \in DirectedSubgraph(G) : IsUndirectedGraph(H)}
-----------------------------------------------------------------------------
(***************************************************************************)
(* A path in a graph is a non-empty sequence of nodes connected by edges.  *)
(* A simple path is a path that does not contain duplicate nodes.          *)
(* Two nodes m and n are connected if there exists a path from m to n.     *)
(* A graph is strongly connected if all of its nodes are connected.        *)
(***************************************************************************)
Path(G) == {p \in Seq(G.node) :
             /\ p # << >>
             /\ \A i \in 1..(Len(p)-1) : <<p[i], p[i+1]>> \in G.edge}

SimplePath(G) ==
    { p \in Path(G) : \A i,j \in 1..Len(p) : p[i] = p[j] => i = j }

AreConnectedIn(m, n, G) == 
  \E p \in Path(G) : (p[1] = m) /\ (p[Len(p)] = n)

IsStronglyConnected(G) == 
  \* A graph is strongly connected if all pairs of nodes are connected.
  \A m, n \in G.node : AreConnectedIn(m, n, G)

=============================================================================
