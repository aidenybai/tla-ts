---- MODULE Equalities ----
EXTENDS Naturals, Sequences, TLC
VARIABLES log, shapes, table, pairs, grown
Shape(n) == IF n % 2 = 0 THEN [kind |-> "even", half |-> n \div 2] ELSE [kind |-> "odd"]
Init ==
  /\ log = <<>>
  /\ shapes = <<Shape(0)>>
  /\ table = [p \in {<<1, "a">>, <<2, "b">>} |-> {}]
  /\ pairs = {}
  /\ grown = (<<0>> :> <<>>)
Next ==
  \/ /\ Len(log) < 2
     /\ \E n \in 0 .. 2 :
          /\ log' = Append(log, [at |-> n, seen |-> {<<n, "x">>}])
          /\ log' /= log
          /\ shapes' = IF Shape(n) = shapes[Len(shapes)] THEN shapes ELSE Append(shapes, Shape(n))
          /\ UNCHANGED <<table, pairs, grown>>
  \/ /\ \E p \in DOMAIN table, n \in {1} :
          /\ table' = [table EXCEPT ![p] = @ \cup {<<n, {n}>>}]
          /\ table' # table
     /\ UNCHANGED <<log, shapes, pairs, grown>>
  \/ /\ \E left, right \in {Shape(1), Shape(2), Shape(4)} :
          /\ pairs' = pairs \cup {<<left = right, <<left>> = <<right>>, [x |-> left] = [x |-> right]>>}
          /\ pairs' /= pairs
     /\ UNCHANGED <<log, shapes, table, grown>>
  \/ /\ \E k \in 1 .. 2, v \in {<<>>, <<"v">>} :
          /\ grown' = (<<k>> :> v) @@ grown
          /\ grown' # grown
     /\ UNCHANGED <<log, shapes, table, pairs>>
Distinct ==
  /\ \A i, j \in DOMAIN log : log[i] = log[j] => log[i].at = log[j].at
  /\ \A p, q \in DOMAIN table : p = q => table[p] = table[q]
====
