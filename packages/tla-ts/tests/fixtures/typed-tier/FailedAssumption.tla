---- MODULE FailedAssumption ----
EXTENDS Naturals
ASSUME \A n \in 0..3 : n + 1 > n
ASSUME \A n \in 0..3 : (CHOOSE m \in 0..n : m > n) > 0
VARIABLE x
Init == x = 0
Next == x' = (x + 1) % 4
====
