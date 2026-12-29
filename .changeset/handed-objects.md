---
"tla": patch
---

Calls a function with an object of the module when the function compares its parameter with that object, as `key === root` does, and an export returns or exports the object. Before, a check could pass although such a call breaks an invariant. A line says so when tla-ts can't tell whether a caller gets the object.
