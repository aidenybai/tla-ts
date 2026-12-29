---
"tla": patch
---

Fixes false proofs. `tla tlapm` now considers that an argument of a law, a contract or a static method can be an object of the module, and so can the result of a call that a contract stands for. A class type rules an object out only by a private or protected member that the object lacks. Before, it skipped the code after a call whose contract returned such an object.
