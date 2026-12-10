---- MODULE SparseFunctionSets ----
EXTENDS Integers
VARIABLES keys, f
Init == keys = {2, 5} /\ f = <<>>
Next == /\ \E g \in {h \in [keys -> {7, 8, 9}] : h[2] # 9} : f' = g
        /\ keys' = IF 3 \in keys THEN keys \ {3} ELSE keys \cup {3}
Small == \A k \in DOMAIN f : f[k] + k < 13
====
