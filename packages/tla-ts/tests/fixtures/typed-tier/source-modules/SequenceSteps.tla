---- MODULE SequenceSteps ----
EXTENDS Naturals, Sequences
VARIABLE s
Init == s = <<>>
Next == s' = IF Len(s) < 3 THEN Append(s, Len(s)) ELSE SubSeq(s, 2, Len(s))
====
