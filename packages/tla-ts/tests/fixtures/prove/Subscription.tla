---- MODULE Subscription ----
EXTENDS Integers, TLAPS
CONSTANTS Subscribers, MaxValue

VARIABLES current, subscribers, from, next, seen

vars == <<current, subscribers, from, next, seen>>

Init ==
  /\ current = 0
  /\ subscribers = {}
  /\ from = [s \in Subscribers |-> 0]
  /\ next = [s \in Subscribers |-> 0]
  /\ seen = [s \in Subscribers |-> {}]

Change(S) ==
  /\ current < MaxValue
  /\ \A s \in S : next[s] = current + 1
  /\ current' = current + 1
  /\ next' = [s \in Subscribers |-> IF s \in S THEN current + 2 ELSE next[s]]
  /\ seen' = [s \in Subscribers |-> IF s \in S THEN seen[s] \cup {current + 1} ELSE seen[s]]
  /\ UNCHANGED <<subscribers, from>>

Subscribe(s) ==
  /\ s \in Subscribers \ subscribers
  /\ seen[s] = {}
  /\ subscribers' = subscribers \cup {s}
  /\ from' = [from EXCEPT ![s] = current]
  /\ next' = [next EXCEPT ![s] = current + 1]
  /\ seen' = [seen EXCEPT ![s] = {current}]
  /\ UNCHANGED current

Receive(s) == \E v \in next[s] .. current :
  /\ s \in subscribers
  /\ seen' = [seen EXCEPT ![s] = @ \cup (next[s] .. v)]
  /\ next' = [next EXCEPT ![s] = v + 1]
  /\ UNCHANGED <<current, subscribers, from>>

Leave(s) ==
  /\ s \in subscribers
  /\ subscribers' = subscribers \ {s}
  /\ UNCHANGED <<current, from, next, seen>>

Next ==
  \/ \E S \in SUBSET subscribers : Change(S)
  \/ \E s \in Subscribers : Subscribe(s) \/ Receive(s) \/ Leave(s)

Spec == Init /\ [][Next]_vars

FairSpec == Spec /\ \A s \in Subscribers : WF_vars(Receive(s))

TypeOK ==
  /\ current \in Nat
  /\ subscribers \subseteq Subscribers
  /\ from \in [Subscribers -> Nat]
  /\ next \in [Subscribers -> Nat]
  /\ seen \in [Subscribers -> SUBSET Nat]

NoGap ==
  \A s \in Subscribers :
    \/ seen[s] = {} /\ s \notin subscribers
    \/ seen[s] = from[s] .. next[s] - 1 /\ from[s] < next[s] /\ next[s] <= current + 1

Inv == TypeOK /\ NoGap

InOrder ==
  [][\A s \in Subscribers : \A new \in seen'[s] \ seen[s], old \in seen[s] : old < new]_vars

Behind(s, v) == s \in subscribers /\ v \in next[s] .. current

Delivers ==
  \A s \in Subscribers, v \in 0 .. MaxValue : Behind(s, v) ~> (v \in seen[s] \/ s \notin subscribers)

Near(s, v, n) == n \in Nat /\ Behind(s, v) /\ v - next[s] < n

Done(s, v) == v \in seen[s] \/ s \notin subscribers

THEOREM
  ASSUME NEW s, NEW v, NEW n
  PROVE  Inv /\ Near(s, v, n) => ENABLED <<Receive(s)>>_vars
<1> SUFFICES ASSUME Inv, Near(s, v, n) PROVE ENABLED <<Receive(s)>>_vars
  OBVIOUS
<1>1. s \in Subscribers /\ s \in subscribers /\ next[s] \in Nat /\ current \in next[s] .. current
  BY DEF Inv, TypeOK, Behind, Near
<1>2. [next EXCEPT ![s] = current + 1] # next
  BY <1>1 DEF Inv, TypeOK
<1> QED BY <1>1, <1>2, ExpandENABLED DEF Receive, vars
====
