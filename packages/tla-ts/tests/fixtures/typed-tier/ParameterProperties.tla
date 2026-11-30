---- MODULE ParameterProperties ----
EXTENDS Naturals
VARIABLE x
I(k) == INSTANCE ParameterStepsInner WITH K <- k
Init == x = 0
Next == x' = (x + 1) % 3
Spec == Init /\ [][Next]_x
StepLow == [][I(2)!AtK' => x = 0]_x
StepHigh == [][I(1)!AtK' => x = 0]_x
====
