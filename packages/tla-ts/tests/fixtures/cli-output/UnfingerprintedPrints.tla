---- MODULE UnfingerprintedPrints ----
EXTENDS Naturals, TLC
VARIABLES a, b
Init == a = 1 \X 1 /\ b = {s \in SUBSET {1} : PrintT(s)}
Next == UNCHANGED <<a, b>>
====
