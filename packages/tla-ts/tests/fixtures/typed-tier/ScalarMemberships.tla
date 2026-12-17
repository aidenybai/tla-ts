---- MODULE ScalarMemberships ----
EXTENDS Naturals
VARIABLES s, b
Init == s = {} /\ b = FALSE
Next ==
  \/ \E k \in 0..3 : s' = s \cup {k} /\ b' = ~b
  \/ s' = {} /\ b' = b
Allowed ==
  /\ s \in (SUBSET (0..3)) \ {{0, 1, 2, 3}}
  /\ s \notin {{0, 1}, {2}, {1, 3}}
  /\ s \in {{}, {0}, {1}, {3}, {0, 2}, {0, 3}, {1, 2}, {0, 1, 3}, {0, 2, 3}, {1, 2, 3}}
  /\ b \in {TRUE} => s # {}
TypeOK == s \in SUBSET (0..3) /\ b \in BOOLEAN
====
