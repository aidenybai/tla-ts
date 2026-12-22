---- MODULE FailedStep ----
EXTENDS Integers
VARIABLE x
Init == x = 0
Next == x' = IF x = 0 THEN 1 ELSE CHOOSE y \in {} : TRUE
Spec == Init /\ [][Next]_x
Live == (x = 1) ~> (x = 0)
====
