---
"tla": patch
---

Fixes false proofs. `tla tlapm` now considers that an argument of a law, a contract or a static method can be an object of the module, whatever its type says, and so can the result of a call that a contract stands for. Before, it skipped the code after a call whose contract returned such an object.

Some valid programs are now refused:

- A constant object that exported code compares with an argument has to be frozen, as in `const none = Object.freeze({ id: 1 })`. The error says so.
- A value of an object type can't be compared with a function, because a function can have such a type too.

One kind of false claim that 0.0.35 refuses now proves. Code that tla-ts can't run, such as an async function, mentions a frozen constant and also uses an object that a caller passes in. If using that object runs code that changes the state, such as a method, a getter or an iterator, the claim is false. Without the constant, 0.0.35 proves such a claim too. `tla tlapm` prints the assumption "use changes nothing that the laws and the contracts read", where `use` is the function's name.
