---- MODULE Leases ----
EXTENDS Naturals, Sequences, TLC
CONSTANTS Nodes, Keys, Nobody
VARIABLES holder, line
vars == <<holder, line>>
Swaps == Permutations(Nodes)
AllSwaps == Permutations(Nodes) \cup Permutations(Keys)

Init == holder = [key \in Keys |-> Nobody] /\ line = <<>>
Ask(node) == Len(line) < 3 /\ line' = Append(line, node) /\ UNCHANGED holder
Grant(key) ==
  /\ line # <<>>
  /\ holder[key] = Nobody
  /\ holder' = [holder EXCEPT ![key] = Head(line)]
  /\ line' = Tail(line)
Free(key) == holder[key] # Nobody /\ holder' = [holder EXCEPT ![key] = Nobody] /\ UNCHANGED line
Next == (\E node \in Nodes : Ask(node)) \/ \E key \in Keys : Grant(key) \/ Free(key)
Unfair == Init /\ [][Next]_vars
Fair == Unfair /\ WF_vars(Next)
Started ==
  /\ holder = [key \in Keys |-> Nobody]
  /\ line \in {<<>>} \cup {<<node>> : node \in Nodes}
  /\ [][Next]_vars

IsShort == Len(line) < 3
StartsLate == line = <<>> \/ Head(line) # CHOOSE node \in Nodes : TRUE
Length == <<holder, Len(line)>>
IsAsked == <>(line # <<>>)
IsEmptied == <>(line = <<>>)
EmptiesLine == []<>(line = <<>>)
FreesKeys == \A key \in Keys : []<>(holder[key] = Nobody)
GrantsAll == []<>(\A key \in Keys : holder[key] # Nobody)
SharesNodes == <>[](\A key, other \in Keys : holder[key] = holder[other])
====
