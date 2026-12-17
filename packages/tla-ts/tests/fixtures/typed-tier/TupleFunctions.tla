---- MODULE TupleFunctions ----
EXTENDS Naturals

VARIABLES n, total

Gap[<<x, y>> \in (0 .. 4) \X (0 .. 4)] == IF x < y THEN y - x + n ELSE x - y

RECURSIVE Fold(_, _, _)
Fold(f, S, acc) ==
  IF S = {} THEN acc ELSE LET x == CHOOSE x \in S : TRUE IN Fold(f, S \ {x}, acc + f[x])

Init == n = 0 /\ total = 0

Next ==
  /\ n < 4
  /\ \E m \in n + 1 .. 4 :
       /\ n' = m
       /\ total' = Fold(Gap, {<<n, m>>, <<m, n>>, <<m, m>>}, Gap[<<n, m>>] + Gap[<<m, 0>>])
       /\ <<n, m>> /= <<0, 4>>

TypeOK == total \in Nat
====
