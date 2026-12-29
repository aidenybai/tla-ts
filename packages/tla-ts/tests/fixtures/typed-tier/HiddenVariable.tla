---- MODULE HiddenVariable ----
EXTENDS Naturals
VARIABLES phase, hidden
vars == <<phase, hidden>>
Init == phase = "new" /\ hidden = 0
Grow == phase' = "grown" /\ hidden' = IF hidden < 2 THEN hidden + 1 ELSE hidden
Rest == phase' = "rested" /\ UNCHANGED hidden
Spec == Init /\ [][Grow \/ Rest]_vars /\ WF_vars(Grow) /\ WF_vars(Rest)
View == phase
LeavesOne == (phase # "new") ~> (hidden # 1)
LeavesZero == (phase # "new") ~> (hidden # 0)
Rests == []<><<Rest>>_vars
====
