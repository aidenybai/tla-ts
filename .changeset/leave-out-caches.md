---
"tla": patch
---

`tla tlapm` now proves programs whose checks fill a library's caches as they run. If a function does the same thing whatever the caches hold, the prover leaves them out of the state. A check that a cache can change is still refused.
