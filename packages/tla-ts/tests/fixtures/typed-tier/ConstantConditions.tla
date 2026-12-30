---- MODULE ConstantConditions ----
EXTENDS Integers, Sequences
CONSTANTS IsReordered, Limit, Order
VARIABLES network, sum
IsListed == Limit > 1 /\ Order = "listed"
Init == network = (IF IsReordered THEN {} ELSE <<>>) /\ sum = 0
Send == \E n \in 1..Limit :
    /\ IF IsReordered THEN network' = network \cup {n} ELSE network' = Append(network, n)
    /\ UNCHANGED sum
Receive ==
    /\ IF IsListed THEN Len(network) \in 1..3 ELSE sum < 4 \/ sum = 1
    /\ IF IsReordered /\ ~IsListed
       THEN \E n \in network : sum' = (sum + n) % 5 /\ network' = network \ {n}
       ELSE sum' = (sum + Head(network)) % 5 /\ network' = Tail(network)
Next == Send \/ Receive
IsSmall == IF IsReordered THEN TRUE ELSE Len(network) < 5
Inv == network \in IF IsReordered THEN SUBSET (1..Limit) ELSE Seq(1..Limit)
====
