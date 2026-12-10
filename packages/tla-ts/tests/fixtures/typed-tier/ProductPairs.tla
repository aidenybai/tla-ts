---- MODULE ProductPairs ----
EXTENDS Naturals
CONSTANT Commands
VARIABLES cmd, bal
Init == cmd = "nil" /\ bal = 0
Next ==
  \E pair \in (1..2) \X Commands :
    /\ pair[1] > bal
    /\ cmd # pair[2]
    /\ cmd' = pair[2]
    /\ bal' = pair[1]
====
