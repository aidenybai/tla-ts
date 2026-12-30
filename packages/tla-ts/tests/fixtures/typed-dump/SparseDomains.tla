---- MODULE SparseDomains ----
EXTENDS Integers, Sequences, TLC
VARIABLES keys, log, sparse, copy

Init == keys = {} /\ log = <<0, 0>> /\ sparse = [index \in DOMAIN log |-> 0] /\ copy \in 1..1000
Next ==
  /\ Len(log) < 5
  /\ log' = Append(log, 0)
  /\ sparse' = IF Len(log) = 3 THEN (15 :> 1) @@ sparse ELSE [index \in DOMAIN log |-> index]
  /\ keys' = DOMAIN sparse
  /\ UNCHANGED copy
====
