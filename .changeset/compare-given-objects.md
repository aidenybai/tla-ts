---
"tla": patch
---

Fixes false proofs. In a law, a contract and a static method, `tla tlapm` treated an argument as different from every object of the module. It now refuses to compare the two by identity.
