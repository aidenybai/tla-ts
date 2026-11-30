---- MODULE InitialUnions ----
EXTENDS Naturals, Sequences
CONSTANT Values
VARIABLES seq, word
Bounded(S) == UNION {[1..n -> S] : n \in 0..3}
Sorted == {s \in Bounded(Values) : \A i, j \in 1..Len(s) : i < j => s[i] <= s[j]}
Init ==
  /\ seq \in Sorted
  /\ word \in Bounded({"a", "b"})
Next == UNCHANGED <<seq, word>>
Apart == Len(seq) = 2 /\ Len(word) = 2 => seq[1] = seq[2] \/ word[1] = word[2]
====
