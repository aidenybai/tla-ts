---- MODULE RecursiveSectionLevel ----
EXTENDS Naturals
VARIABLE x
RECURSIVE Sum(_), Stay(_)
Sum(n) == IF n = 0 THEN 0 ELSE n + Sum(n - 1)
Stay(n) == IF n = 0 THEN x' = x ELSE Stay(n - 1)
Init == x = 0
Next == x' = (x + 1) % 4 \/ Stay(2)
Inv == Sum(x) < 10
====
