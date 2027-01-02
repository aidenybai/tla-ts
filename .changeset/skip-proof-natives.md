---
"tla": patch
---

`tla tlapm` takes 9% to 15% fewer instructions on a small program and about 30% fewer on a small TLA+ spec. It no longer loads the model checker, and Node now caches the compiled code of the prover.
