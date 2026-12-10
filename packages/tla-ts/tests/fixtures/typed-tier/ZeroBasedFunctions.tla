---- MODULE ZeroBasedFunctions ----
EXTENDS Naturals
VARIABLES f, n
Init == n = 1 /\ f = [i \in 0..0 |-> 0]
Next == n < 3 /\ n' = n + 1 /\ \E g \in [0..n -> 0..1] : f' = g
Invariant == f \in [0..(n - 1) -> 0..1]
====
