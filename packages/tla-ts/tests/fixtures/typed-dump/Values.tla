---- MODULE Values ----
EXTENDS Integers, Sequences, TLC
CONSTANT Nil
Names == {"plain", "SUBSET1", "with space", "tab\t", "quote\"", "back\\slash"}
VARIABLES messages, log, view, names, table, isOpen, copy

Init ==
  /\ messages = {}
  /\ log = <<>>
  /\ view = [owner |-> Nil, zones |-> <<>>]
  /\ names = {"b", "a"}
  /\ table = [name \in Names |-> {}]
  /\ isOpen = FALSE
  /\ copy \in 1..30

Step == \E name \in Names, count \in {Len(log) - 1} :
  /\ Len(log) < 2
  /\ messages' = messages \cup {[type |-> name, body |-> [count |-> count, who |-> "node-" \o name], acks |-> {count, 1000000}]}
  /\ log' = Append(log, <<name, count, isOpen>>)
  /\ view' = [owner |-> Nil, zones |-> <<{name}, {}>>]
  /\ names' = names \cup {name, "aa"}
  /\ table' = [table EXCEPT ![name] = @ \cup {count, 20000000}]
  /\ isOpen' = ~isOpen
  /\ UNCHANGED copy
Repeat == log = <<>> /\ copy = 1 /\ \E step \in 1..10000 : UNCHANGED <<messages, log, view, names, table, isOpen, copy>>
Next == Step \/ Repeat
====
