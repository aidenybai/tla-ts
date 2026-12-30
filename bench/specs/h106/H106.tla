---- MODULE H106 ----
EXTENDS Integers, Sequences, FiniteSets, TLC
CONSTANTS N, K
VARIABLES x, y, z, f, s, q, h
vars == <<x, y, z, f, s, q, h>>
Init == x \in 0..1 /\ y = 0 /\ z = 0 /\ f = [i \in 0..2 |-> 0] /\ s = {} /\ q = <<>> /\ h \in {0, 1}
A0 ==
  /\ TRUE
  /\ x' = (x + 2) % N
  /\ y' = y
  /\ z' = (z + 1) % 5
  /\ f' = [f EXCEPT ![1] = (@ + 1) % 3]
  /\ s' = s
  /\ q' = IF q = <<>> THEN q ELSE Tail(q)
  /\ h' = h
A1 ==
  /\ TRUE
  /\ x' = x
  /\ y' = y
  /\ z' = IF z < 4 THEN z + 1 ELSE z
  /\ f' = [f EXCEPT ![x % 3] = z % 3]
  /\ s' = s
  /\ q' = q
  /\ h' = h
A2 ==
  /\ z < 3
  /\ x' = y
  /\ y' = (x + y) % N
  /\ z' = z
  /\ f' = f
  /\ s' = s
  /\ q' = IF Len(q) < K THEN Append(q, z % 2) ELSE q
  /\ h' = h
Next == A0 \/ A1 \/ A2
Spec == Init /\ [][Next]_vars /\ SF_vars(A1) /\ WF_vars(A0)
V == <<y, z, s, h, f, q>>
Inv == x < N
C == Cardinality(s) < 5
P0 == []<>(x = 0)
P1 == []<>ENABLED A2 => []<>(x = 0)
====
