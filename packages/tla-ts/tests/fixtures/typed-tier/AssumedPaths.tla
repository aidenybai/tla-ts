---- MODULE AssumedPaths ----
EXTENDS Naturals, Sequences, FiniteSets
Support(R) == {r[1] : r \in R} \cup {r[2] : r \in R}
Reach(R) ==
  LET BoundedSeq(S, n) == UNION {[1..i -> S] : i \in 0..n}
      S == Support(R)
  IN  {<<s, t>> \in S \X S :
         \E p \in BoundedSeq(S, Cardinality(S) + 1) :
            /\ Len(p) > 1
            /\ p[1] = s
            /\ p[Len(p)] = t
            /\ \A i \in 1..(Len(p) - 1) : <<p[i], p[i + 1]>> \in R}
Paths(R(_, _), S, s, t) ==
  LET CR[n \in Nat, v \in S] ==
        IF n = 0 THEN R(s, v)
                 ELSE \/ CR[n - 1, v]
                      \/ \E u \in S : CR[n - 1, u] /\ R(u, v)
  IN  CR[Cardinality(S) - 1, t]
ASSUME \A N \in 0..3 : \A R \in SUBSET ((1..N) \X (1..N)) :
         LET Edge(s, t) == <<s, t>> \in R
             S == Support(R)
         IN  \A s, t \in S : Paths(Edge, S, s, t) <=> <<s, t>> \in Reach(R)
VARIABLE x
Init == x = 0
Next == x' = (x + 1) % 4
====
