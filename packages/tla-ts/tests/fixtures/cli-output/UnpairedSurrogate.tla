---- MODULE UnpairedSurrogate ----
EXTENDS Sequences, TLC
VARIABLE x
Init == x = "a" /\ PrintT(SubSeq("a😀b", 2, 2))
Next == x' = SubSeq("a😀b", 3, 3)
Inv == x = "a"
====
