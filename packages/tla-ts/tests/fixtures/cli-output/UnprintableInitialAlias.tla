---- MODULE UnprintableInitialAlias ----
EXTENDS Integers, TLC
VARIABLE x
Init == x = 1
Next == x' = x
Inv == x = 2
Alias == [printed |-> {y \in 1..2 : PrintT(y)}, unprintable |-> [{1, "a"} -> {}]]
====
