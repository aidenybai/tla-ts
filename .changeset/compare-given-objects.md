---
"tla": patch
---

Fixes false proofs. `tla tlapm` now considers that an argument of a law, a contract or a static method can be an object of the module, and so can the result of a call that a contract stands for. Before, it skipped the code after a call whose contract returned such an object.
