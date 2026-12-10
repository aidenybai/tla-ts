---- MODULE StutteringConstraint ----
EXTENDS Naturals
VARIABLE x
Init == x = 0
Next == x' = x
Con == 1 \div x' > 0
====
