---- MODULE RefinedVotes ----
EXTENDS Naturals
CONSTANT Acceptors
VARIABLES msgs, round
votes == [a \in Acceptors |-> {m[2] : m \in {sent \in msgs : sent[1] = a}}]
Init == msgs = {} /\ round = 0
Next ==
  \/ \E a \in Acceptors : <<a, round>> \notin msgs /\ msgs' = msgs \cup {<<a, round>>} /\ UNCHANGED round
  \/ round < 2 /\ round' = round + 1 /\ UNCHANGED msgs
V == INSTANCE VoteRounds
Refines == V!Spec
====
