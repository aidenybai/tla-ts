---- MODULE StepLoopBounds ----
EXTENDS Naturals, FiniteSets
Shift(S, k) == {s + k : s \in S}
VARIABLES c, d
Low == 0..d
Init == c = 0 /\ d = 0
Next ==
  \E i \in 1..3 :
    /\ c' = (c + i) % 5
    /\ \E j \in Shift({c}, i) :
         \E k \in {x \in 0..c : x # j} \cup {c'} :
           \E m \in Shift(Low, 1) :
             \E n \in Shift({c'}, 1) :
               LET T == {y \in Shift(0..c, i) : y > m} IN
                 d' = (j + k + m + n + Cardinality(T)) % 4
====
