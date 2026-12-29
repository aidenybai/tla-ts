---
"tla": patch
---

Fixes false proofs. `tla tlapm` now considers that an argument of a law, a contract or a static method can be an object of the module, whatever its type says, and so can the result of a call that a contract stands for. Before, it skipped the code after a call whose contract returned such an object.

Some valid programs are now refused:

- A constant object that exported code compares with an argument has to be frozen, as in `const none = Object.freeze({ id: 1 })`. The error says so.
- A value of an object type can't be compared with a function, because a function can have such a type too.

A proof assumes that callers don't change JavaScript's built-in prototypes, such as `String.prototype`.
