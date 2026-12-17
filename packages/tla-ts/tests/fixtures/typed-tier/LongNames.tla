---- MODULE LongNames ----
EXTENDS Naturals
VARIABLES position, heading, visits
Headings == {"east", "northwest"}
Init ==
  /\ position = [horizontal |-> 0, vertical |-> 0]
  /\ heading = "east"
  /\ visits = [direction \in Headings |-> 0]
East ==
  /\ position' = [position EXCEPT !.horizontal = (@ + 1) % 180]
  /\ heading' = "east"
  /\ visits' = [visits EXCEPT !["east"] = (@ + 1) % 3]
NorthWest ==
  /\ position' = [position EXCEPT !.vertical = (@ + 1) % 160]
  /\ heading' = "northwest"
  /\ visits' = [visits EXCEPT !["northwest"] = (@ + 1) % 2]
Next == East \/ NorthWest
====
