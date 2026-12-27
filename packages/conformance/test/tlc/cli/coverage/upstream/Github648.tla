(*---
description: Ported from TLC's Github648Test, with -coverage.
source: tlatools/org.lamport.tlatools/test/tlc2/tool/Github648Test.java
outcome: success
config: |
  INIT Init
  NEXT Next
  INVARIANT Inv
  CONSTANT Graph <- TestGraph
args:
  - -coverage
  - "9999"
---*)
	--------------------- MODULE Github648 -----------------------------
EXTENDS TLC, Naturals, Sequences, FiniteSets

BoundedSeqTLCEval(S, n) ==
  \* The TLCEval here must not cache the value, because it depends on the
  \* context, ie. S and n.
  UNION {TLCEval([1..m -> S]) : m \in 0..n}

ASSUME Cardinality(BoundedSeqTLCEval(BoundedSeqTLCEval({1,2}, 2), 2)) = 57

-----------------------------------------------------------------------------
BoundedSeq(S, n) ==
  UNION {[1..m -> S] : m \in 0..n}

-----------------------------------------------------------------------------
DirectedGraphs(nodes) ==
    [edge : SUBSET (nodes \X nodes)]

TestGraph ==
    \* The definition of TestGraph is evaluated multiple times.  If the def.
    \* involves TLC!RandomElement or Randomization!* the invariant Inv below
    \* will be violated *without* the TLCEval.
    TLCEval(
    	LET g == RandomElement(DirectedGraphs(1..3)) 
    	IN [ edge |-> g.edge \cup {<<1,1>>} ]
    )

-----------------------------------------------------------------------------
CONSTANT Graph

VARIABLE v, w
vars == <<v, w>>

Init ==
    /\ v \in Graph.edge
    /\ w \in Graph.edge

Next ==
    /\ v' \in Graph.edge
    /\ w' \in Graph.edge

Inv ==
    /\ v \in Graph.edge
    /\ v \in TestGraph.edge
    /\ w \in Graph.edge
    /\ w \in TestGraph.edge
    /\ TLCEval(Cardinality(
    	TLCEval(BoundedSeq(
    		TLCEval(BoundedSeq({1,2,3}, 3)), 3)))) = 65641

=============================================================================

(*--- recorded
all:
  exit: 0
  transcript: |-
    2269:0 Computed 2 initial states...
    2269:0 Computed 4 initial states...
    2269:0 Computed 8 initial states...
    2269:0 Computed 16 initial states...
    2269:0 Computed 32 initial states...
    2190:0 Finished computing initial states: 36 distinct states generated at <date>.
    2193:0 Model checking completed. No error has been found.
      Estimates of the probability that TLC did not check all reachable states
      because two distinct states had the same fingerprint:
      calculated (optimistic):  val = 2.5E-15
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <v line 44, col 10 to line 44, col 10 of module Github648>: 0
    2779:0 <w line 44, col 13 to line 44, col 13 of module Github648>: 0
    2773:0 <Init line 47, col 1 to line 47, col 4 of module Github648>: 36:36
    2221:0   line 48, col 8 to line 48, col 23 of module Github648: 1
    2221:0   line 49, col 8 to line 49, col 23 of module Github648: 36
    2221:0   |line 49, col 14 to line 49, col 23 of module Github648: 6
    2772:0 <Next line 51, col 1 to line 51, col 4 of module Github648>: 0:1296
    2221:0   line 52, col 8 to line 52, col 24 of module Github648: 216
    2221:0   |line 52, col 15 to line 52, col 24 of module Github648: 36
    2221:0   line 53, col 8 to line 53, col 24 of module Github648: 1296
    2221:0   |line 53, col 15 to line 53, col 24 of module Github648: 216
    2774:0 <Inv line 55, col 1 to line 55, col 3 of module Github648>
    2221:0   line 56, col 5 to line 62, col 62 of module Github648: 36
    2221:0   |line 56, col 8 to line 56, col 23 of module Github648: 36
    2221:0   |line 57, col 8 to line 57, col 27 of module Github648: 36
    2221:0   |line 58, col 8 to line 58, col 23 of module Github648: 36
    2221:0   |line 59, col 8 to line 59, col 27 of module Github648: 36
    2221:0   |line 60, col 8 to line 62, col 62 of module Github648: 36
    2221:0   ||line 60, col 8 to line 62, col 54 of module Github648: 36
    2221:0   |||line 60, col 16 to line 62, col 53 of module Github648: 1
    2221:0   ||||line 61, col 9 to line 62, col 52 of module Github648: 1
    2221:0   |||||line 61, col 17 to line 62, col 51 of module Github648: 1
    2221:0   ||||||line 26, col 3 to line 26, col 34 of module Github648: 1
    2775:0   |||||||line 26, col 9 to line 26, col 34 of module Github648: 1:131290
    2775:0   ||||||||line 26, col 10 to line 26, col 20 of module Github648: 4:326526
    2221:0   |||||||||line 26, col 11 to line 26, col 14 of module Github648: 4
    2221:0   |||||||||line 26, col 19 to line 26, col 19 of module Github648: 4
    2221:0   ||||||||line 26, col 30 to line 26, col 33 of module Github648: 1
    2221:0   ||||||line 62, col 17 to line 62, col 47 of module Github648: 1
    2221:0   |||||||line 62, col 25 to line 62, col 46 of module Github648: 1
    2221:0   ||||||||line 26, col 3 to line 26, col 34 of module Github648: 1
    2775:0   |||||||||line 26, col 9 to line 26, col 34 of module Github648: 1:69094
    2775:0   ||||||||||line 26, col 10 to line 26, col 20 of module Github648: 4:186
    2221:0   |||||||||||line 26, col 11 to line 26, col 14 of module Github648: 4
    2221:0   |||||||||||line 26, col 19 to line 26, col 19 of module Github648: 4
    2221:0   ||||||||||line 26, col 30 to line 26, col 33 of module Github648: 1
    2775:0   ||||||||line 62, col 36 to line 62, col 42 of module Github648: 1:75
    2202:0 End of statistics.
    2199:0 1332 states generated, 36 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 1.
    2268:0 The average outdegree of the complete state graph is 0 (minimum is 0, the maximum 0 and the 95th percentile is 0).
---*)
