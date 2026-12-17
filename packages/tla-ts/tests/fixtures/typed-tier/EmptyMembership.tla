---- MODULE EmptyMembership ----
EXTENDS Naturals, TLC
VARIABLE v
Fail(i, name) == Assert(i < 3, name)
Init == v = 0
Next == v' = v /\ Fail(v + 3, "x") \notin {}
====
