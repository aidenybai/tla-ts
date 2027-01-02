---
"tla": patch
---

Fixes false proofs about the name and the length of a function that a caller passes. `tla tlapm` and `prove()` took `given.name` for the name of the parameter and `given.length` for 0, so they proved claims that break for most callers. Both are unknown now. Proofs can use text that they don't know: they join it, measure it, compare it by its known parts, and use it as a key.
