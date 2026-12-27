---- MODULE K680 ----
EXTENDS Integers, FiniteSets, TLC
VARIABLES x, y, ms, w, pr
vars == <<x, y, ms, w, pr>>
Init == x \in 0..1 /\ y = 0 /\ ms = {} /\ w = {40} /\ pr = {}
A0(k) ==
  /\ x' = (x + 1) % 4
  /\ y' = (y + 1) % 4
  /\ ms' = {e \in ms : ~(e.t = "c" /\ e.n = 2)}
  /\ w' = w
  /\ pr' = pr
A1(k) ==
  /\ (x = k)
  /\ x' = k
  /\ y' = (y + 1) % 4
  /\ ms' = ms
  /\ w' = w
  /\ pr' = IF Cardinality(pr) > 2 THEN {} ELSE pr \cup {<<x, k>>}
A2(k) ==
  /\ (Cardinality(w) < 3)
  /\ x' = x
  /\ y' = (y + 1) % 4
  /\ ms' = {e \in ms : ~(e.t = "a" /\ e.n = y)}
  /\ w' = w
  /\ pr' = pr
A3(k) ==
  /\ x' = k
  /\ y' = y
  /\ ms' = IF Cardinality(ms) > 2 THEN {} ELSE ms \cup {[t |-> "b", n |-> y, p |-> x]}
  /\ w' = IF Cardinality(w) > 3 THEN {33} ELSE w \cup {30 + k}
  /\ pr' = pr
A4(k) ==
  /\ x' = x
  /\ y' = x
  /\ ms' = {e \in ms : ~(e.t = "a" /\ e.n = k)}
  /\ w' = IF Cardinality(w) > 3 THEN {33} ELSE w \cup {30 + k}
  /\ pr' = pr
Next == \E k \in 0..3 : A0(k) \/ A1(k) \/ A2(k) \/ A3(k) \/ A4(k)
Spec == Init /\ [][Next]_vars
Bound == TLCGet("level") < 8
Inv == \E k \in 0..1 : ((x = k /\ (Cardinality(w) < 2)) \/ (x # k /\ ([t |-> "b", n |-> k, p |-> 0] \in ms))) \/ ({e \in ms : e.n = y /\ e.p = y} = {}) \/ (1 \in w) \/ Cardinality(ms) < 4
====
