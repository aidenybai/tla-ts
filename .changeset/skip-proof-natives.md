---
"tla": patch
---

`tla tlapm` takes about 2% fewer instructions to start on a program. It no longer loads the code that only a model check needs, and Node now caches the compiled code of the prover.
