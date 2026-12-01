---- MODULE SharedStepAtoms ----
EXTENDS Naturals
VARIABLES x, y
Total == x + y
Init == x = 0 /\ y = 0
Next ==
  \/ x < 2 /\ x' = x + 1 /\ y' = y
  \/ y < 2 /\ y' = y + 1 /\ x' = x
  \/ x = 2 /\ y = 2 /\ x' = 0 /\ y' = 0
Spec == Init /\ [][Next]_<<x, y>> /\ WF_<<x, y>>(Next)
Grows == []<><<Total' > Total>>_Total
Resets == []<><<Total' < Total>>_Total
====
