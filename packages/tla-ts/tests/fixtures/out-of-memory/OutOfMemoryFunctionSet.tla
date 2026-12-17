---- MODULE OutOfMemoryFunctionSet ----
EXTENDS Naturals
VARIABLE x
Init == x \in {f \in [1 .. 134217729 -> {1}] : TRUE}
Next == UNCHANGED x
====
