---- MODULE ConstantTables ----
EXTENDS Integers, FiniteSets
VARIABLES x, y
Nodes == 0..5
Nbrs(n) == {m \in Nodes : (m + n) % 3 = 0}
Share(n) == 12 \div n
Init == x = 1 /\ y = 0
Next == \E n \in Nodes :
          /\ n # 0
          /\ x \in Nbrs(n) \/ x = 1
          /\ \E m \in Nbrs(n) : x' = m
          /\ y' = (y + Share(n)) % 5
Inv == \A n \in Nodes : Cardinality(Nbrs(n)) = 2
====
