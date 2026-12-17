---- MODULE MappedUnions ----
EXTENDS Naturals
VARIABLE board
Shift(p) == {(q + 1) % 6 : q \in p}
Moves ==
  {IF Shift(p) \cap UNION (board \ {p}) = {} THEN (board \ {p}) \cup {Shift(p)} ELSE board :
     p \in board}
Init == board = {{0}, {1}, {3, 4}}
Next == board' \in Moves
Apart == {2, 3} \notin board
====
