---- MODULE EnabledSubstitutionStarved ----
EXTENDS EnabledSubstitution
StarvedSpec == Init /\ [][Step \/ Finish]_<<count, done>> /\ WF_<<count, done>>(Step)
====
