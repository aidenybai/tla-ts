---- MODULE Pages ----
EXTENDS Integers
Rows == [row \in 1..200 |-> [column \in 1..12 |-> {30}]]
VARIABLES rows, copy, isMoved

Init == rows = Rows /\ copy \in 1..700 /\ isMoved = FALSE
Next == ~isMoved /\ isMoved' = TRUE /\ UNCHANGED <<rows, copy>>
====
