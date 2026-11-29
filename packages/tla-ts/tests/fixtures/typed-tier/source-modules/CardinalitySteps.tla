---- MODULE CardinalitySteps ----
EXTENDS Naturals, FiniteSets
VARIABLE x
Init == x = 0
Next == x' = (x + Cardinality({x, x + 1})) % 5
====
