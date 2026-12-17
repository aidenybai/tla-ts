---- MODULE BoundedZeroSequences ----
EXTENDS Naturals, FiniteSets
VARIABLE word
ZSeqOfLength(S, n) == IF n = 0 THEN {<<>>} ELSE [0 .. (n - 1) -> S]
ZSeq(S, max) == UNION {ZSeqOfLength(S, n) : n \in 0 .. max}
ZLen(s) == IF s = <<>> THEN 0 ELSE Cardinality(DOMAIN s)
Init == word = <<>>
Next ==
  \E c \in {1, 2} :
    word' =
      IF ZLen(word) = 3
      THEN <<>>
      ELSE [i \in 0 .. ZLen(word) |-> IF i < ZLen(word) THEN word[i] ELSE c]
TypeOK == word \in ZSeq({1, 2}, 3)
Short == word \notin ZSeq({2}, 3) \/ ZLen(word) < 3
====
