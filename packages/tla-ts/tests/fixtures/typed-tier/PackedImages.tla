---- MODULE PackedImages ----
EXTENDS Integers, TLC
CONSTANTS Server, Value
VARIABLES count, msgs, pairs, idle, seen, stamps
Perms == Permutations(Server) \union Permutations(Value)
Init ==
  /\ count = [s \in Server |-> 0]
  /\ msgs = {}
  /\ pairs = {}
  /\ idle = Server
  /\ seen = {}
  /\ stamps = {}
Next ==
  \E s \in Server, v \in Value :
    /\ count' = [count EXCEPT ![s] = (@ + 1) % 23]
    /\ msgs' = {m \in msgs : m.from # s} \union
         IF count[s] % 2 = 0
           THEN {[type |-> "a", bal |-> count[s] - 1, from |-> s]}
           ELSE {[type |-> "c", bal |-> count[s] - 3, from |-> s, val |-> v, ok |-> count[s] > 2]}
    /\ pairs' = IF count[s] = 6 THEN pairs \union {<<s, -2>>} ELSE pairs
    /\ idle' = IF count[s] = 6 THEN idle \ {s} ELSE idle
    /\ seen' = IF count[s] = 9 THEN seen \union {v} ELSE seen
    /\ stamps' = {m \in stamps : m.by # s} \union
         {[by |-> s, at |-> IF count[s] = 12 THEN 2000000000 ELSE count[s], to |-> -count[s]]}
====
