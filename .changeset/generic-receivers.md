---
"tla": patch
---

Fixes false proofs about `RegExp.prototype.toString`, the `flags` of a `RegExp` and `Date.prototype.toJSON` on other objects. They now read the object's own properties and methods, as JavaScript does. `tla tlapm` proved the false claim that `RegExp.prototype.toString.call({ source: "a", flags: "g" })` throws, and it ignored a `Date`'s own `toISOString` in `JSON.stringify`.
