---- MODULE FailedView ----
EXTENDS Integers, TLC
VARIABLE x
Init == x = 0 /\ TLCSet(1, 0)
Next == x < 3 /\ x' = x + 1
View == IF x = 2 /\ TLCSet(1, TLCGet(1) + 1) /\ TLCGet(1) > 1 THEN 1 \div 0 ELSE x
====
