---- MODULE Redefined ----
EXTENDS Naturals
VARIABLE x
Inc(n) == n + 1
Init == x = Inc(0)
Next == x' = Inc(x) % 3
[] a == a
====
