---- MODULE VoteRounds ----
EXTENDS Naturals
CONSTANT Acceptors
VARIABLES votes, round
Voted(a, r) == r \in votes[a]
Vote(a) ==
  /\ ~Voted(a, round)
  /\ \A b \in Acceptors \ {a} : Voted(b, round) => round > 0
  /\ votes' = [votes EXCEPT ![a] = @ \cup {round}]
  /\ UNCHANGED round
Advance == round < 2 /\ round' = round + 1 /\ UNCHANGED votes
Next == \E a \in Acceptors : Vote(a) \/ Advance
Init == votes = [a \in Acceptors |-> {}] /\ round = 0
Spec == Init /\ [][Next]_<<votes, round>>
====
