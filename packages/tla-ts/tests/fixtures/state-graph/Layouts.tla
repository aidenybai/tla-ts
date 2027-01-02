---- MODULE Layouts ----
EXTENDS Integers, Sequences, TLC
CONSTANTS NoOne, n_1

VARIABLES step, log, votes, odd, nested

Word(size) == [index \in 1..size |-> "word"]
Message(index) == [type |-> "request", from |-> index - 2, isRead |-> index % 2 = 0]

Init ==
  /\ step = 0
  /\ log = <<>>
  /\ votes = [node \in 0..5 |-> {}]
  /\ odd = {1, 2}
  /\ nested = [inner |-> <<>>]

Next ==
  /\ step < 5
  /\ step' = step + 1
  /\ log' = Append(log, Message(step))
  /\ votes' = [node \in 0..5 |-> {<<node, vote>> : vote \in 0..(step * (node % 2))}]
  /\ odd' = CASE step = 0 -> <<NoOne, Word(14)>>
              [] step = 1 -> <<n_1, Word(14)>>
              [] step = 2 -> [low |-> 1..3, words |-> Word(14)]
              [] step = 3 -> {[name_with_underscore |-> Word(size)] : size \in 1..4}
              [] OTHER -> <<"say \"hi\"", Word(14)>>
  /\ nested' = [inner |-> <<nested, {<<step>>}>>, words |-> Word(step * 4)]
====
