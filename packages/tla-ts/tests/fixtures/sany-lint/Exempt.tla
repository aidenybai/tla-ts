---- MODULE Exempt ----
VARIABLE phase
Down(s) == [phase |-> s]
Init == phase = [phase |-> "down"]
Next == UNCHANGED phase
====
