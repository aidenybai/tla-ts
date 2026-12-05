---- MODULE KeyedFunctions ----
EXTENDS Naturals, TLC
VARIABLES wide, pairs
Init ==
  /\ wide = [i \in 40 .. 60 |-> 0]
  /\ pairs = [p \in {1, 2} \X {"a", "b"} |-> 0]
Next ==
  \/ \E i \in {41, 47, 59} :
       /\ wide[i] < 2
       /\ wide' = [wide EXCEPT ![i] = @ + 1]
       /\ UNCHANGED pairs
  \/ \E p \in {<<1, "a">>, <<2, "b">>, <<2, "a">>} :
       /\ pairs[p] < wide[41] + wide[59]
       /\ pairs' = [pairs EXCEPT ![p] = @ + 1]
       /\ UNCHANGED wide
  \/ /\ wide[47] = 2
     /\ wide' = (39 :> pairs[<<1, "a">>]) @@ wide
     /\ pairs' = (<<3, "c">> :> wide[59]) @@ pairs
Bounded == \A i \in DOMAIN wide : wide[i] <= 4
====
