---- MODULE ActionConstraints ----
EXTENDS Naturals
VARIABLES x, y
vars == <<x, y>>
Init == x = 0 /\ y \in {0, 1}
Next ==
  \/ x' = (x + 1) % 5 /\ y' = y
  \/ y' = (y + 1) % 4 /\ x' = x
  \/ x' = y /\ y' = x
Spec == Init /\ [][Next]_vars /\ WF_vars(Next)
Slow == x' <= x + 1
Rising == y' >= y \/ x' = 0
Reaches == <>(x = 4)
====
