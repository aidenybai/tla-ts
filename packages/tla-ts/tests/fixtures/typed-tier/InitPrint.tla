---- MODULE InitPrint ----
EXTENDS Naturals, TLC
VARIABLE x
Init == x \in 0..2
Next == x' = (x + 1) % 5
Watch == x # 2 \/ PrintT(<<"seen", x>>)
====
