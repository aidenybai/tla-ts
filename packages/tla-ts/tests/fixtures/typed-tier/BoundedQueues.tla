---- MODULE BoundedQueues ----
EXTENDS Naturals, Sequences
VARIABLES queue, cap
Init == queue = <<>> /\ cap = 1
Next ==
  \/ Len(queue) < cap /\ \E m \in {1, 2} : queue' = Append(queue, m) /\ UNCHANGED cap
  \/ cap < 3 /\ cap' = cap + 1 /\ UNCHANGED queue
  \/ queue # <<>> /\ queue' = Tail(queue) /\ UNCHANGED cap
TypeOK == queue \in UNION {[1..n -> {1, 2}] : n \in 0..cap}
====
