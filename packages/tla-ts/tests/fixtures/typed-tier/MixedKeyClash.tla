---- MODULE MixedKeyClash ----
EXTENDS Naturals, TLC
CONSTANT Nil
VARIABLES tables, copy
Init == tables = <<Nil :> 0, Nil :> 0>> /\ copy = tables
Step(r) == tables[r] = (Nil :> 0) /\ tables' = [tables EXCEPT ![r] = [k \in 1..1 |-> 0]] /\ UNCHANGED copy
Next == \E r \in 1..2 : Step(r)
Same == tables # copy \/ TRUE
====
