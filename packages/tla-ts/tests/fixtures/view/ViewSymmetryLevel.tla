---- MODULE ViewSymmetryLevel ----
EXTENDS Integers, TLC
CONSTANT Nodes
VARIABLES step, owner
Init == step = 0 /\ owner \in Nodes
Keep == step < 3 /\ step' = step + 1 /\ owner' = owner
Pass == step < 3 /\ step' = step + 1 /\ owner' \in Nodes
KeepSpec == Init /\ [][Keep]_<<step, owner>> /\ WF_<<step, owner>>(Keep)
PassSpec == Init /\ [][Pass]_<<step, owner>> /\ WF_<<step, owner>>(Pass)
Done == <>(step = 3)
View == <<TLCGet("level"), owner>>
Symmetry == Permutations(Nodes)
====
