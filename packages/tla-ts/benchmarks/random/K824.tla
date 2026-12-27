---- MODULE K824 ----
EXTENDS Integers, FiniteSets, TLC
VARIABLES x, y, ms, w, pr
vars == <<x, y, ms, w, pr>>
Init == x \in 0..1 /\ y = 0 /\ ms = {} /\ w = {40} /\ pr = {}
A0(k) ==
  /\ ((x = k /\ ({x, 1} \subseteq w)) \/ (x # k /\ (\E e \in ms : e.t = "b" /\ e.n = x)))
  /\ (x # y)
  /\ x' = (x + 1) % 4
  /\ y' = y
  /\ ms' = IF Cardinality(ms) > 2 THEN {e \in ms : e.n = x /\ e.p = k} ELSE ms \cup {[t |-> "a", n |-> 0, p |-> x]}
  /\ w' = w \ {33}
  /\ pr' = pr
A1(k) ==
  /\ (Cardinality({e \in ms : e.t = "a" /\ e.n = 2}) < 1)
  /\ ((x = k /\ (\E e \in w : e > x /\ e # y)) \/ (x # k /\ (Cardinality({e \in ms : e.t = "a" /\ e.n = k}) = 2)))
  /\ x' = x
  /\ y' = y
  /\ ms' = ms
  /\ w' = {x, y, 40}
  /\ pr' = {<<e[2], e[1]>> : e \in pr}
A2(k) ==
  /\ x' = k
  /\ y' = x
  /\ ms' = ms
  /\ w' = w
  /\ pr' = pr
A3(k) ==
  /\ (k \notin w)
  /\ x' = x
  /\ y' = y
  /\ ms' = IF Cardinality(ms) > 2 THEN {e \in ms : e.n = x /\ e.p = k} ELSE ms \cup {[t |-> "b", n |-> 1, p |-> 0]}
  /\ w' = w \ {x}
  /\ pr' = pr
A4(k) ==
  /\ (\A e \in ms : e.t = "a" => e.n # y)
  /\ x' = x
  /\ y' = Cardinality(w) % 4
  /\ ms' = ms
  /\ w' = w
  /\ pr' = IF Cardinality(pr) > 2 THEN {} ELSE pr \cup {<<x, k>>}
Next == \E k \in 0..3 : A0(k) \/ A1(k) \/ A2(k) \/ A3(k) \/ A4(k)
Spec == Init /\ [][Next]_vars
Bound == TLCGet("level") < 8
Inv == \E k \in 0..1 : (<<k, k>> \in pr) \/ (IF x = k THEN (Cardinality({e \in ms : e.t = "b" /\ e.n = 1}) > 2) ELSE (\E e \in w : e > y /\ e # y)) \/ ((x = k /\ ({x, 0} \subseteq w)) \/ (x # k /\ ({e \in ms : e.n = 1 /\ e.p = 1} # {}))) \/ Cardinality(ms) < 4
====
