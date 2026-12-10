---- MODULE MixedKeys ----
EXTENDS Naturals, TLC
CONSTANTS C, D
VARIABLE x
Init == x = 1
Next == x' = 3 - x
Inv == [i \in 1..2 |-> i] # (C :> x) @@ (D :> 2)
====
