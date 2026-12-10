---- MODULE AssumedClosure ----
EXTENDS Naturals, FiniteSets
Support(R) == {r[1] : r \in R} \cup {r[2] : r \in R}
R ** T == {<<r, t>> \in Support(R) \X Support(T) :
             \E s \in Support(R) \cap Support(T) : <<r, s>> \in R /\ <<s, t>> \in T}
RECURSIVE Closure(_)
Closure(R) == IF R ** R \subseteq R THEN R ELSE Closure(R \cup R ** R)
ASSUME \A N \in 0..2 : \A R \in SUBSET ((1..N) \X (1..N)) : R \subseteq Closure(R)
ASSUME \A R \in SUBSET ((1..2) \X (1..2)) : Cardinality(Closure(R)) <= 4
VARIABLE x
Init == x = 0
Next == x' = (x + 1) % 4
====
