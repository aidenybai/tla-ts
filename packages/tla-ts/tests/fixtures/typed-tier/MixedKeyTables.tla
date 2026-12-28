---- MODULE MixedKeyTables ----
EXTENDS Naturals, TLC
CONSTANT Nil
VARIABLES tables, copy
Init == tables = [r \in 1..2 |-> Nil :> 0] /\ copy = tables
Add(r) == \E k \in 1..2 : tables' = [tables EXCEPT ![r] = (k :> 1) @@ @] /\ UNCHANGED copy
Drop(r) == tables' = [tables EXCEPT ![r] = Nil :> 0] /\ UNCHANGED copy
Save == copy' = tables /\ copy' # copy /\ UNCHANGED tables
Next == Save \/ \E r \in 1..2 : Add(r) \/ Drop(r)
Same == tables = copy => \A r \in 1..2 : DOMAIN tables[r] = DOMAIN copy[r]
====
