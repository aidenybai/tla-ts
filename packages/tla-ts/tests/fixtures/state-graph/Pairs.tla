---- MODULE Pairs ----
EXTENDS Naturals, Sequences
VARIABLE text
RECURSIVE Repeat(_, _)
Repeat(string, times) == IF times = 0 THEN string ELSE Repeat(string \o string, times - 1)
Init == text = Repeat("😀", 19)
Next == UNCHANGED text
====
