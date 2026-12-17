---- MODULE Clash ----
VARIABLE phase
Msg == [phase |-> "down"]
Init == phase = Msg
Next == UNCHANGED phase
====
