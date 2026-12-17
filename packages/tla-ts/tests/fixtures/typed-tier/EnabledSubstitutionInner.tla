---- MODULE EnabledSubstitutionInner ----
EXTENDS Naturals
VARIABLES total, finished
Init == total = 0 /\ finished = FALSE
Grow == total < 4 /\ total' = total + 1 /\ UNCHANGED finished
Finish == total = 4 /\ ~finished /\ finished' = TRUE /\ UNCHANGED total
Spec == Init /\ [][Grow \/ Finish]_<<total, finished>> /\ WF_<<total, finished>>(Finish)
====
