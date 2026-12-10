---- MODULE BitsSpec ----
EXTENDS Integers, Bitwise
VARIABLE x
Init == x = -1
Next == x' = IF x < 0 THEN shiftR(x, 29) ELSE ((Not(x) | (x & 2)) ^^ 1)
====
