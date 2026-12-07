---- MODULE Counter ----
EXTENDS Integers
VARIABLE count

Init == count = 0
Next == count' = count + 1

Small == count < 3
====
