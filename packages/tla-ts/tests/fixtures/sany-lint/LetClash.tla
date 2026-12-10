---- MODULE LetClash ----
VARIABLE phase
Msg == LET down == "down" IN [phase |-> down]
Init == phase = Msg
Next == UNCHANGED phase
====
