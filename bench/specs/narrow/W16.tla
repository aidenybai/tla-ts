---- MODULE W16 ----
EXTENDS Integers
CONSTANTS W, D
VARIABLES n, a, b
Init == n = 0 /\ a \in 0..(W - 1) /\ b = 0
Step(k) == n < D /\ n' = n + 1 /\ a' = (a * 3 + n + k) % W /\ b' = (b + a) % 5
Next == \E k \in 0..2 : Step(k)
Range == a \in 0..(W - 1) /\ b \in 0..4 /\ n <= D
====
