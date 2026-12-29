---
"tla": patch
---

Fixes false proofs. `tla tlapm` now considers that an argument of a law, a contract or a static method can be an object of the module, whatever its type says, and so can the result of a call that a contract stands for. Before, it skipped the code after a call whose contract returned such an object.

It refuses to compare a value of an object type with a function, because a function can have such a type too.
