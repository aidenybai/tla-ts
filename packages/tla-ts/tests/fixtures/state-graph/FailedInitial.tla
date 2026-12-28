---- MODULE FailedInitial ----
EXTENDS Integers
VARIABLE x
Init == x \in {2, 1}
Next == x' = x
Spec == Init /\ [][Next]_x
Answered == (x = 7) ~> (x = 8)
Reached == <>(<<1, 2>> = x)
====
