---- MODULE ViewLasso ----
EXTENDS Naturals
VARIABLES x, y
Init == x = 0 /\ y = FALSE
A == x' = 1 - x /\ UNCHANGED y
B == x' = 0 /\ y' = TRUE
Spec == Init /\ [][A \/ B]_<<x, y>> /\ WF_<<x, y>>(A) /\ WF_<<x, y>>(B)
View == x
Prop == <>[]y
====
