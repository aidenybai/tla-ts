---- MODULE PrimedExpressions ----
EXTENDS Naturals
VARIABLES x, y

Sum == x + y

Pair(k) == <<x, k>>

Init == x = 0 /\ y = 0

Grow ==
  /\ x < 3
  /\ x' = x + 1
  /\ y' \in {y, y + 1}
  /\ (x + y)' > Sum + 1

Step ==
  /\ y < 3
  /\ y' = y + 1
  /\ UNCHANGED x
  /\ Pair(y)'[2] = y + 1
  /\ {x, y}' # {x, y}

Next == Grow \/ Step

Inv == x <= 3 /\ y <= 6
====
