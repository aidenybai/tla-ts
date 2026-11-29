---- MODULE UnenumerableImages ----
EXTENDS Naturals
VARIABLE f
Init == f = [i \in 1 .. 1 |-> 0]
Next == f' = [i \in 1 .. 1 |-> (f[1] + 1) % 3]
TypeOK == f \in UNION {[1 .. n -> Nat] : n \in 1 .. 2}
====
