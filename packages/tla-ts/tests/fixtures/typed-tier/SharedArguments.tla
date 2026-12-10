---- MODULE SharedArguments ----
EXTENDS Naturals
VARIABLE n

Holds(k) == \E d \in 1..k : d = k

Twice(a) == IF Holds(a) THEN (a + a) % 1000 ELSE a

RECURSIVE Total(_)
Total(k) == IF k = 0 THEN 1 ELSE Twice(Total(k - 1))

Init == n = 0

Next == n < 40 /\ n' = n + 1

Bounded == Total(n) < 1000
====
