---- MODULE StateAssumption ----
EXTENDS Naturals
VARIABLE x
Next == x < 2 /\ x' = x + 1
Spec == x = 0 /\ [][Next]_x
CONSTANT Op(_)
T(a) == x = a
ASSUME Op(1)
Prop == <>(x = 2)
====
