---- MODULE UnprintableInitialState ----
EXTENDS Integers
VARIABLE x
Init == x = <<[{1, "a"} -> {}], 1>>
Next == x' = x
Inv == x[2] = 2
====
