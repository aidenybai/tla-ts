---- MODULE LetRecursion ----
EXTENDS Naturals
VARIABLES x, steps
Init == x = 0 /\ steps = 0
Next ==
  LET RECURSIVE Sum(_)
      Sum(n) == IF n = 0 THEN 0 ELSE n + Sum(n - 1)
  IN /\ x < 10
     /\ \E d \in 1..2 : x' = Sum(x) + d
     /\ steps' = steps + 1
Invariant ==
  LET RECURSIVE Factorial(_)
      Factorial(n) == IF n = 0 THEN 1 ELSE n * Factorial(n - 1)
  IN Factorial(steps) >= steps
====
