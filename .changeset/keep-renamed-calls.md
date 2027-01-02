---
"tla": patch
---

Evaluate the value given to a `LET ... INSTANCE` once when definitions of that instance call each other inside another instance, as TLC does. A random value could make an invariant fail that holds.
