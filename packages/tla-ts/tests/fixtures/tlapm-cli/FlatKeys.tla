---- MODULE FlatKeys ----
EXTENDS Integers, TLAPS

THEOREM \A p, q \in Int : {n \in Int : n = p - q} = {n \in Int : n = q - p} OBVIOUS

THEOREM \A p, q \in Int : {n \in Int : n = p - q} = {n \in Int : n + q = p} OBVIOUS
====
