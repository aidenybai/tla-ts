---- MODULE OutsideDomain ----
EXTENDS Naturals
ASSUME \A n \in 1..2 : n + 1 > n
ASSUME LET f[n \in Nat, v \in 1..2] == IF n = 0 THEN v ELSE f[n - 1, v] IN f[1, 3] = 3
VARIABLE x
Init == x = 0
Next == x' = (x + 1) % 4
====
