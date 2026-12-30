---- MODULE Keys ----
EXTENDS Integers, TLC
VARIABLES sparse, nested, reply, count, copy

Init == sparse = <<>> /\ nested = {} /\ reply = <<>> /\ count = 0 /\ copy \in 1..60

Step ==
  /\ count < 3
  /\ count' = count + 1
  /\ UNCHANGED copy
  /\ sparse' = (count :> count) @@ (-count :> 7) @@ sparse
  /\ reply' = IF count = 1 THEN <<>> ELSE [count |-> count]
  /\ \E low \in {1, 30000}, isLow \in BOOLEAN :
       nested' = nested \cup {{<<{low, low + 1}, isLow>>, <<{}, isLow>>, <<{low, 5, 6, 7, 100000, 1000001, 100002, 100003, 100004}, TRUE>>}}
Repeat == count = 0 /\ copy = 1 /\ \E step \in 1..10000 : UNCHANGED <<sparse, nested, reply, count, copy>>
Next == Step \/ Repeat
====
