---- MODULE FilterAlias ----
EXTENDS Naturals, TLC
Increasing == {f \in [1..3 -> 1..4] : \A i \in 1..2 : f[i] < f[i + 1]}
Alias == Increasing
ASSUME PrintT(Alias)
====
