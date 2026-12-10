---- MODULE TupleDomain ----
EXTENDS Naturals

VARIABLES n, total

Gap[<<x, y>> \in (0 .. 3) \X (0 .. 3)] == IF x < y THEN y - x + n ELSE x - y

RECURSIVE Fold(_, _, _)
Fold(f, S, acc) ==
  IF S = {} THEN acc ELSE LET x == CHOOSE x \in S : TRUE IN Fold(f, S \ {x}, acc + f[x])

Init == n = 0 /\ total = 0

Next == n' = n + 1 /\ total' = Fold(Gap, {<<n, n + 1>>}, 0)
====
