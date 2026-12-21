---- MODULE NonBooleanSafety ----
EXTENDS Naturals
VARIABLE x
Init == x = 0
Next == x < 3 /\ x' = x + 1
Spec == Init /\ [][Next]_x
Bounded == [](x > 0 => [](x > 1))
Settle == <>[](x = 5)
Stop == <>[](x \cap 2)
====
