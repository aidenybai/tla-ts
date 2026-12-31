---
"tla": patch
---

`tla tlapm` and `prove()` now prove more contracts of a function that has some code that they can't model. Before, one such statement stopped the proof of the whole contract. Now only the calls that reach the statement stay unproved, so a contract that says nothing about those calls can prove, such as `typeof args[0] === "number" || exit.value === 0` for a statement that runs for numbers only.
