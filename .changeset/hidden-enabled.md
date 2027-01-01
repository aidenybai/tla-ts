---
"tla": patch
---

`tla tlapm` looks into hidden definitions before it applies `ENABLEDaxioms`. It took a hidden action for one without primed variables, so it proved `ENABLED (A /\ B)` for `A == x' = 1` and `B == x' = 2`.
