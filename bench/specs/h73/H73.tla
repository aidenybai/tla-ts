---- MODULE H73 ----
EXTENDS Integers, Sequences, FiniteSets, TLC
CONSTANTS N, K
VARIABLES x, y, z, f, s, q, h
vars == <<x, y, z, f, s, q, h>>
Init == x \in 0..1 /\ y = 0 /\ z = 0 /\ f = [i \in 0..2 |-> 0] /\ s = {} /\ q = <<>> /\ h \in {0, 1}
A0 ==
  /\ TRUE
  /\ x' = x
  /\ y' = y
  /\ z' = (z + 1) % 5
  /\ f' = f
  /\ s' = s
  /\ q' = IF q = <<>> THEN q ELSE Tail(q)
  /\ h' = h
A1 ==
  /\ TRUE
  /\ x' = x
  /\ y' = y
  /\ z' = (z + 1) % 5
  /\ f' = [f EXCEPT ![x % 3] = z % 3]
  /\ s' = {i \in s : i < z}
  /\ q' = q
  /\ h' = h
A2 ==
  /\ f[1] < 2
  /\ Len(q) < K
  /\ x' = (x + 1) % N
  /\ y' = x
  /\ z' = IF z < 4 THEN z + 1 ELSE z
  /\ f' = f
  /\ s' = s \cup {z}
  /\ q' = q
  /\ h' = h
A3 ==
  /\ Len(q) < K
  /\ x' = (x + 1) % N
  /\ y' = y
  /\ z' = z
  /\ f' = f
  /\ s' = {i \in s : i < z}
  /\ q' = q
  /\ h' = h
Next == A0 \/ A1 \/ A2 \/ A3
Spec == Init /\ [][Next]_vars /\ WF_vars(A1) /\ SF_vars(A0) /\ WF_vars(A3) /\ WF_vars(A2)
V == <<y, z, s, q, h>>
Inv == x < N
C == Cardinality(s) < 5
P0 == (h = 2) ~> (h = 0)
====
