---- MODULE LatePrint ----
EXTENDS Naturals, TLC
VARIABLES x, y
Init == x \in 0..2 /\ y = 0
Next == /\ x' \in {(x + 1) % 7, (x + 3) % 7}
        /\ y' = (y + x) % 5
        /\ x = 5 /\ y = 4 => PrintT(<<"step", x, y, x'>>)
Watch == x + y < 10 \/ PrintT(<<"seen", x, y>>)
Mark == y # 3 \/ TLCSet(1, x)
Seed == TLCSet(1, 0)
ASSUME Seed
Report == PrintT(TLCGet(1))
====
