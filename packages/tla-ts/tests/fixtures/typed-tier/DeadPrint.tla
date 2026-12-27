---- MODULE DeadPrint ----
EXTENDS Naturals, TLC
VARIABLES x, y
Init == x \in 0..2 /\ y = 0
Step(z) == x' = (x + z) % 7 /\ y' = (y + x) % 5
Next == \E z \in {1, 3} : Step(z) /\ (x' > 6 => PrintT(<<"step", x, y>>))
Watch == x < 7 \/ Print(<<"seen", x, y>>, FALSE)
Mark == x < 7 \/ TLCSet(1, x)
Report == PrintT(TLCGet(1))
ASSUME TLCSet(1, 0)
====
