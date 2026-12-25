---- MODULE LateLabels ----
EXTENDS Naturals, Sequences
VARIABLES x, y, label
Letters == <<"a", "b", "c", "d", "e", "f", "g", "h">>
Init == x = 0 /\ y = 0 /\ label = "none"
Next ==
  /\ \/ x < 160 /\ x' = x + 1 /\ y' = y
     \/ y < 160 /\ y' = y + 1 /\ x' = x
  /\ label' = IF x + y > 308 THEN "late-" \o Letters[1 + ((x + y) % 8)] ELSE "none"
====
