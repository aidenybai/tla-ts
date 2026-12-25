---- MODULE JoinedOrder ----
EXTENDS Naturals, Sequences
VARIABLES names, first, step
Init == names = {} /\ first = "" /\ step = 0
Next ==
  \/ /\ step = 1
     /\ names' = names \cup {letter \o "1" : letter \in {"a"}}
     /\ step' = 2
     /\ UNCHANGED first
  \/ /\ step = 0
     /\ names' = {letter \o "1" : letter \in {"z"}}
     /\ step' = 1
     /\ UNCHANGED first
  \/ /\ step = 2
     /\ first' = (CHOOSE name \in names : TRUE)
     /\ step' = 3
     /\ UNCHANGED names
IsLaterNameFirst == first = "" \/ first \in {letter \o "1" : letter \in {"a"}}
====
