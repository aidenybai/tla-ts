---
"tla": patch
---

Fixes false proofs. `tla tlapm` now considers that an argument of a law, a contract or a static method can be an object of the module, whatever its type says, and so can the result of a call that a contract stands for. Before, it skipped the code after a call whose contract returned such an object.

Some valid programs are now refused:

- A constant object that exported code compares with an argument has to be frozen, as in `const none = Object.freeze({ id: 1 })`. The error says so.
- A value of an object type can't be compared with a function, because a function can have such a type too.

One kind of false claim that 0.0.35 refuses now proves. An async function compares its argument with a frozen constant and then reads a getter or calls a method of the argument, which changes the state. Without the comparison, 0.0.35 proves such a claim too. `tla tlapm` prints the assumption "use changes nothing that the laws and the contracts read", where `use` is the function's name.
