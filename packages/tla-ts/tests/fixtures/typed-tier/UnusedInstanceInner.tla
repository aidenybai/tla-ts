---- MODULE UnusedInstanceInner ----
EXTENDS Naturals
VARIABLES x, flag
None == CHOOSE n : n \notin Nat
Vars == <<x, flag>>
Low(value) == value < 3
====
