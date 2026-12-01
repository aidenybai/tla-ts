---- MODULE UnusedInstance ----
EXTENDS Naturals
VARIABLES x, flag
Init == x = 0 /\ flag = FALSE
Next ==
  LET I == INSTANCE UnusedInstanceInner IN
  \/ I!Low(x) /\ x' = x + 1 /\ UNCHANGED flag
  \/ x > 0 /\ flag' = ~flag /\ UNCHANGED x
Invariant == LET I == INSTANCE UnusedInstanceInner IN I!Low(x) \/ x = 3
====
