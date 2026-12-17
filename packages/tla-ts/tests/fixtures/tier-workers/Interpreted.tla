---- MODULE Interpreted ----
EXTENDS Naturals, TLC
VARIABLE x
Init == x = 1
Next == x < 512 /\ x' \in {2 * x, 2 * x + 1}
\* The typed tier compiles no ToString, so the interpreter checks the spec.
Kept == ToString(x' % 3) # "0"
====
