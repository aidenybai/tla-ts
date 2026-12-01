---- MODULE InfiniteSubsets ----
EXTENDS Integers
VARIABLE boxes
Boxes == [content : {"a", "b"}, age : Int]
Init == boxes = {}
Next == \E content \in {"a", "b"}, age \in 0..2 : boxes' = boxes \cup {[content |-> content, age |-> age]}
TypeOK == boxes \subseteq Boxes /\ boxes \subseteq [content : {"a", "b"}, age : Nat]
====
