---- MODULE UnrecoveredViolation ----
EXTENDS Naturals
VARIABLES x, h
Init == x = 0 /\ h = 0
To(a, b) == x' = a /\ h' = b
Next == \/ x = 0 /\ To(1, 0)
        \/ x = 0 /\ To(3, 0)
        \/ x = 0 /\ To(2, 0)
        \/ x = 2 /\ To(1, 0)
        \/ x = 2 /\ To(1, 1)
        \/ x = 1 /\ h = 1 /\ To(3, 0)
Spec == Init /\ [][Next]_<<x, h>>
Q == [](x = 2 => [](h = 1 => [](x # 3)))
V == x
====
