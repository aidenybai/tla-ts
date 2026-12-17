---- MODULE ActionArguments ----
EXTENDS Naturals
VARIABLES x, y
Keep(A) == A /\ UNCHANGED y
Twice(A) == Keep(A) /\ x' > x
Step(n) == x' = (x + n) % 5
Init == x = 0 /\ y = 0
Next == Twice(Step(1)) \/ Keep(Step(3)) \/ (y' = y + 1 /\ UNCHANGED x)
Small == y < 3
====
