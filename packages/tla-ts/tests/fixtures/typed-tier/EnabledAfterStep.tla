---- MODULE EnabledAfterStep ----
EXTENDS Naturals
VARIABLES x, y

vars == <<x, y>>

Inc == x < 2 /\ x' = x + 1 /\ UNCHANGED y

Flip == y' = 1 - y /\ ~ENABLED Inc /\ UNCHANGED x

Reset == x = 2 /\ x' = 0 /\ ENABLED Flip /\ y' = y

Init == x = 0 /\ y = 0

Next == Inc \/ Flip \/ Reset

Spec == Init /\ [][Next]_vars /\ WF_vars(Inc) /\ WF_vars(Flip) /\ WF_vars(Reset)

Live == []<>(x = 0)
====
