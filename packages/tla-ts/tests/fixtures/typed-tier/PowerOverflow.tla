---- MODULE PowerOverflow ----
EXTENDS Naturals
VARIABLE n
Init == n = 0
Next == n' = n + 1
Bounded == 2 ^ n > 0
====
