---- MODULE InitialFilters ----
EXTENDS Naturals, FiniteSets
CONSTANT Node
VARIABLES edges, picked, start, word
Pairs == {pair \in SUBSET Node : Cardinality(pair) = 2}
Groups == {{n, m} : n, m \in Node}
Sorted == {s \in [1..2 -> 0..2] : s[1] <= s[2]}
Assign(variable, value) == variable = value
Init ==
  /\ edges \in {set \in SUBSET Pairs : Cardinality(set) <= 2}
  /\ picked \in UNION Groups
  /\ Assign(start, CHOOSE n \in Node : n # picked)
  /\ word \in Sorted
Next ==
  /\ \E edge \in edges : edges' = edges \ {edge}
  /\ UNCHANGED <<picked, start, word>>
====
