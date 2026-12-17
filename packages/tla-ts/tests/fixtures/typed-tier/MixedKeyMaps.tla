---- MODULE MixedKeyMaps ----
EXTENDS Naturals, FiniteSets, TLC
CONSTANT null
VARIABLES state, levels
vars == <<state, levels>>
Init == state = null /\ levels = [s \in {} |-> 0]
Next == \E s \in 1..3 \ DOMAIN levels :
          /\ state' = s
          /\ levels' = (state' :> Cardinality(DOMAIN levels)) @@ levels
Spec == Init /\ [][Next]_vars /\ WF_vars(Next)
Distinct == (null :> 0) @@ levels # (null :> 1) @@ levels
Ordered == Cardinality({(null :> 0) @@ levels, (null :> 1) @@ levels, levels}) = 3
Done == <>(Cardinality(DOMAIN levels) = 3)
====
