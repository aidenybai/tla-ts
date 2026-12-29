---- MODULE N295 ----
EXTENDS Integers, Sequences, FiniteSets, TLC
CONSTANTS P, None
VARIABLES deep, slot
Perms == Permutations(P)
Init == deep = [p \in P |-> <<0, None>>] /\ slot = [p \in P |-> 0]
Deep0(p, q) == deep[p][1] = 0 /\ deep' = [deep EXCEPT ![p] = <<q, 0>>] /\ UNCHANGED <<slot>>
Deep1(p, q) == deep[p][2] = 0 /\ deep' = [deep EXCEPT ![p][2] = p] /\ UNCHANGED <<slot>>
Deep2(p, q) == deep[p][2] = p /\ deep' = [deep EXCEPT ![p] = <<0, None>>] /\ UNCHANGED <<slot>>
Slot0(p, q) == (\A z \in P : deep[z][2] # z) /\ slot[p] = 0 /\ slot' = [slot EXCEPT ![p] = q] /\ UNCHANGED <<deep>>
Slot1(p, q) == slot[p] \in P /\ slot' = [slot EXCEPT ![p] = 1] /\ UNCHANGED <<deep>>
Slot2(p, q) == slot[p] = 1 /\ slot' = [slot EXCEPT ![p] = 0] /\ UNCHANGED <<deep>>
Next == \E p, q \in P : Deep0(p, q) \/ Deep1(p, q) \/ Deep2(p, q) \/ Slot0(p, q) \/ Slot1(p, q) \/ Slot2(p, q)
Small == \A z \in P : slot[z] # z
====
