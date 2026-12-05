---- MODULE SetOperations ----
EXTENDS Naturals, Sequences
CONSTANTS n1, n2
VARIABLES vs, es, marks, kinds
Genesis == <<>>
Round(v) == IF v = Genesis THEN 0 ELSE v[2]
Init ==
  /\ vs = {Genesis}
  /\ es = {}
  /\ marks = {40}
  /\ kinds = {[kind |-> "a", from |-> n1, at |-> 0]}
Add ==
  \E n \in {n1, n2}, r \in 1 .. 2 :
    LET v == <<n, r>>
        parents == {w \in vs : Round(w) = r - 1}
    IN /\ v \notin vs
       /\ parents # {}
       /\ vs' = vs \cup {v}
       /\ es' = es \cup {<<v, w>> : w \in parents}
       /\ marks' = marks \cup {40 + r, 50 + r}
       /\ kinds' = kinds \cup {[kind |-> "b", from |-> n, at |-> r]}
Drop ==
  \E v \in vs \ {Genesis} :
    /\ \A e \in es : e[2] # v
    /\ vs' = vs \ {v}
    /\ es' = es \ {e \in es : e[1] = v}
    /\ marks' = marks \cap {40, 41, 51}
    /\ kinds' = kinds \ {[kind |-> "b", from |-> v[1], at |-> v[2]]}
Next == Add \/ Drop
Closed ==
  /\ {e[1] : e \in es} \subseteq vs
  /\ {e[2] : e \in es} \subseteq vs
  /\ \A e \in es : Round(e[1]) = Round(e[2]) + 1
  /\ 40 \in marks
  /\ \A k \in kinds : k.kind = "b" => <<k.from, k.at>> \in vs
====
