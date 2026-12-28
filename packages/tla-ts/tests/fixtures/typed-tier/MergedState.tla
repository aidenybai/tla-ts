---- MODULE MergedState ----
EXTENDS Naturals
VARIABLES shown, hidden
vars == <<shown, hidden>>
Init == shown = 0 /\ hidden = 0
Set == hidden' = 1 /\ UNCHANGED shown
Clear == hidden' = 0 /\ UNCHANGED shown
Spec == Init /\ [][Set \/ Clear]_vars /\ WF_vars(Set)
View == shown
Cleared == (hidden = 1) ~> (hidden = 0)
====
