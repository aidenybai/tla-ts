---- MODULE Bits ----
EXTENDS Integers, Bitwise, TLC
ASSUME PrintT(<<shiftR(-1, 1), shiftR(12, 2), 12 & 10, 12 | 10, 12 ^^ 10, Not(9)>>)
====
