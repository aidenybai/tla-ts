---- MODULE SubsetRanges ----
EXTENDS Naturals, FiniteSets
VARIABLES f, g, n
Init == f \in [1..2 -> SUBSET {1, 2}] /\ g \in [{"b", "a"} -> SUBSET {"b", "a"}] /\ n = 0
Next == n = 0 /\ n' = 1 /\ UNCHANGED <<f, g>>
Mixed == n = 0 \/ Cardinality(f[1]) + 2 * Cardinality(f[2]) + 4 * Cardinality(g["a"]) # 7
====
