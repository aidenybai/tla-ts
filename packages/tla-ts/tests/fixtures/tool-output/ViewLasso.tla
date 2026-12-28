---- MODULE ViewLasso ----
EXTENDS Naturals
CONSTANT Start
VARIABLES x, y
vars == <<x, y>>
Init == x = Start /\ y = FALSE
A == x' = (IF x = 0 THEN 1 ELSE 0) /\ y' = IF x = 0 THEN ~y ELSE y
B == x = 0 /\ UNCHANGED x /\ y' = ~y
Spec == Init /\ [][A \/ B]_vars /\ WF_vars(A) /\ SF_vars(B)
View == x
Settles == <>[](x = 0)
Moves == []<><<A \/ B>>_vars
LeavesLoop == []<><<~(IF x = 0 /\ y THEN B ELSE A)>>_vars
====
