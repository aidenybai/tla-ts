---- MODULE LongStates ----
EXTENDS Naturals, Sequences
VARIABLES n, text
RECURSIVE Repeat(_, _)
Repeat(string, times) == IF times = 0 THEN string ELSE Repeat(string \o string, times - 1)
Init == n = 0 /\ text = Repeat("a", 18)
Next == n < 5 /\ n' = n + 1 /\ UNCHANGED text
Spec == Init /\ [][Next]_<<n, text>> /\ WF_<<n, text>>(Next)
Ends == <>(n = 5)
====
