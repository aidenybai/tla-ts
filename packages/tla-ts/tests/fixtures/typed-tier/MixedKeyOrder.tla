---- MODULE MixedKeyOrder ----
EXTENDS Naturals, FiniteSets, TLC
CONSTANTS C, D
VARIABLE x
Init == x = 1
Next == x' = 3 - x
Inv == Cardinality({[i \in 1..2 |-> i], (C :> x) @@ (D :> 2)}) = 2
====
