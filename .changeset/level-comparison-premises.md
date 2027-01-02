---
"tla": patch
---

Fixes false proofs by `LevelComparison`. It ignored the assumptions of a cited fact, renamed constants that the fact doesn't declare, and confused a renamed constant with a bound variable of the goal. It proved `ASSUME NEW c, NEW d, c = 1 PROVE d = 1`, for example. If a cited fact fits the goal but its assumptions don't match the step's, the provers decide the step. `tla tlapm` proves each `LevelComparison` step again instead of using a saved result.
