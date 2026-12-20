---- MODULE UnfingerprintedLazyArgument ----
VARIABLE x
f[n \in {1, 2}] == f[n, 1]
Init == x = 0
Next == f[1] /\ x' = x
====
