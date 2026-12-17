---- MODULE LoopDependentBounds ----
EXTENDS Naturals, FiniteSets
Shift(S, k) == {s + k : s \in S}
Upto == [n \in 0..3 |-> 0..n]
VARIABLE c
Kept(n) ==
  {x \in 1..n :
     /\ LET T == {x} IN \E y \in T \cup {c} : y = x
     /\ \E y \in Shift({c}, x) : y = x + c
     /\ LET Plus(k) == {x + k} IN \E y \in Plus(c) : y = x + c
     /\ \A z \in {x} : \E y \in {z} \cup {c} : y = x
     /\ \E y \in Upto[x] \cup {c} : y = x
     /\ \A z \in 1..2 : \E y \in Shift(1..x, c) : y = x + c}
Init == c = 0
Next == c' = (c + Cardinality(Kept(3))) % 6
====
