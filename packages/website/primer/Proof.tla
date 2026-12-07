---- MODULE Proof ----
EXTENDS Integers, TLAPS
VARIABLE count

Init == count = 0
Next == count' = count + 1
Spec == Init /\ [][Next]_count

NonNegative == count \in Nat

THEOREM Spec => []NonNegative
<1>1. Init => NonNegative
  BY DEF Init, NonNegative
<1>2. NonNegative /\ [Next]_count => NonNegative'
  BY DEF NonNegative, Next
<1>3. QED
  BY <1>1, <1>2, PTL DEF Spec
====
