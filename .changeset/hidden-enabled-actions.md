---
"tla": patch
---

Fixes false proofs by `ENABLEDaxioms`. With `A == x' = 1` and `B == x' = 2`, it proved `ENABLED (A /\ B)` from `ENABLED A /\ ENABLED B` when the step didn't expand the definitions. It now finds the variables that hidden definitions prime. If both actions may prime the same variable, the provers decide the step. `tla tlapm` proves each `ENABLEDaxioms` step again instead of using a saved result.
