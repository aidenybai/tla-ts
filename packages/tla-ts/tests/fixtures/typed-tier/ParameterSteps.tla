---- MODULE ParameterSteps ----
EXTENDS Naturals
VARIABLE x
I(k) == INSTANCE ParameterStepsInner WITH K <- k
Init == x = 0
Next == x' = (x + 1) % 3
Spec == Init /\ [][Next]_x /\ WF_x(Next)
Both == I(1)!Reaches /\ I(5)!Reaches
====
