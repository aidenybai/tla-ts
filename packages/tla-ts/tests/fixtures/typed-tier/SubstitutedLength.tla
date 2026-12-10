---- MODULE SubstitutedLength ----
EXTENDS Naturals, Sequences
VARIABLE s
Size(t) == 5
Init == s = <<>>
Next == s' = IF Size(s) < 3 THEN Append(s, Size(s)) ELSE Tail(s)
====
