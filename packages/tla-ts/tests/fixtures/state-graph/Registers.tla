---- MODULE Registers ----
EXTENDS Integers, TLC
VARIABLE x
Init == x = 0
Next == x' = (x + 1) % 3
Spec == Init /\ [][Next]_x /\ WF_x(Next)
Live == []<>(x = 0)
Shown == [
  x |-> x,
  level |-> TLCGet("level"),
  distinct |-> TLCGet("distinct"),
  queue |-> TLCGet("queue")
]
====
