---- MODULE Powers ----
EXTENDS Integers
VARIABLE n
Init == n = 0
Next == n < 30 /\ n' = n + 1
Bases == {base \in -2..3 : base # 0}
Invariant ==
  /\ 2 ^ n >= 1
  /\ (-2) ^ n # 0
  /\ \A base \in Bases : base ^ (n % 7) = IF n % 7 = 0 THEN 1 ELSE base * base ^ ((n % 7) - 1)
====
