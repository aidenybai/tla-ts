---- MODULE ViolatedAssumption ----
EXTENDS Naturals, FiniteSets
Support(R) == {r[1] : r \in R} \cup {r[2] : r \in R}
R ** T == {<<r, t>> \in Support(R) \X Support(T) :
             \E s \in Support(R) \cap Support(T) : <<r, s>> \in R /\ <<s, t>> \in T}
ASSUME \A R \in SUBSET ((1..2) \X (1..2)) : R ** R \subseteq Support(R) \X Support(R)
ASSUME \A R \in SUBSET ((1..2) \X (1..2)) : R ** R \subseteq R
VARIABLE x
Init == x = 0
Next == x' = (x + 1) % 4
====
