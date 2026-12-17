---- MODULE InlineChain ----
EXTENDS Naturals
VARIABLE x
J0(m) == m + 1
J1(m) == IF m % 2 = 0 THEN J0(m) ELSE J0(m)
J2(m) == IF m % 2 = 0 THEN J1(m) ELSE J1(m)
J3(m) == IF m % 2 = 0 THEN J2(m) ELSE J2(m)
J4(m) == IF m % 2 = 0 THEN J3(m) ELSE J3(m)
J5(m) == IF m % 2 = 0 THEN J4(m) ELSE J4(m)
J6(m) == IF m % 2 = 0 THEN J5(m) ELSE J5(m)
J7(m) == IF m % 2 = 0 THEN J6(m) ELSE J6(m)
J8(m) == IF m % 2 = 0 THEN J7(m) ELSE J7(m)
J9(m) == IF m % 2 = 0 THEN J8(m) ELSE J8(m)
J10(m) == IF m % 2 = 0 THEN J9(m) ELSE J9(m)
J11(m) == IF m % 2 = 0 THEN J10(m) ELSE J10(m)
J12(m) == IF m % 2 = 0 THEN J11(m) ELSE J11(m)
J13(m) == IF m % 2 = 0 THEN J12(m) ELSE J12(m)
J14(m) == IF m % 2 = 0 THEN J13(m) ELSE J13(m)
J15(m) == IF m % 2 = 0 THEN J14(m) ELSE J14(m)
J16(m) == IF m % 2 = 0 THEN J15(m) ELSE J15(m)
J17(m) == IF m % 2 = 0 THEN J16(m) ELSE J16(m)
J18(m) == IF m % 2 = 0 THEN J17(m) ELSE J17(m)
J19(m) == IF m % 2 = 0 THEN J18(m) ELSE J18(m)
J20(m) == IF m % 2 = 0 THEN J19(m) ELSE J19(m)
J21(m) == IF m % 2 = 0 THEN J20(m) ELSE J20(m)
J22(m) == IF m % 2 = 0 THEN J21(m) ELSE J21(m)
J23(m) == IF m % 2 = 0 THEN J22(m) ELSE J22(m)
J24(m) == IF m % 2 = 0 THEN J23(m) ELSE J23(m)
Init == x = 0
Next == x < 3 /\ x' = J24(x)
====
