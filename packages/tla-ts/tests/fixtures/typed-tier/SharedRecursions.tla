---- MODULE SharedRecursions ----
EXTENDS Naturals, Sequences
VARIABLES x, y, log

RECURSIVE Xor(_, _, _, _)
Xor(a, b, n, m) ==
  LET exp == 2^n
  IN IF m = 0 THEN 0 ELSE exp * (((a \div exp) + (b \div exp)) % 2) + Xor(a, b, n + 1, m \div 2)

a ^^ b == IF a >= b THEN Xor(a, b, 0, a) ELSE Xor(b, a, 0, b)

RECURSIVE Reverse(_)
Reverse(s) == IF s = <<>> THEN <<>> ELSE Append(Reverse(Tail(s)), Head(s))

Init == x = 0 /\ y = 0 /\ log = <<>>

Next ==
  /\ Len(log) < 3
  /\ \E k \in 1..3 :
       LET RECURSIVE Shift(_)
           Shift(n) == IF n = 0 THEN k ELSE Shift(n - 1) + 1
       IN /\ x' = x ^^ Shift(k)
          /\ y' = (y ^^ (2 * k)) % 8
          /\ log' = Reverse(Append(log, x ^^ y))

Inv == Reverse(Reverse(log)) = log /\ Reverse(<<TRUE, FALSE>>) = <<FALSE, TRUE>> /\ x ^^ x = 0
====
