---- MODULE Pages ----
EXTENDS Integers
Rows == [row \in 1..200 |-> [column \in 1..12 |-> {30}]]
VARIABLES rows, copy, isMoved

Init == rows = Rows /\ copy \in 1..700 /\ isMoved = FALSE
Step == ~isMoved /\ isMoved' = TRUE /\ UNCHANGED <<rows, copy>>
Repeat == ~isMoved /\ copy = 1 /\ \E step \in 1..10000 : UNCHANGED <<rows, copy, isMoved>>
Next == Step \/ Repeat
====
