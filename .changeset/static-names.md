---
"tla": patch
---

Fixes false proofs about static fields. `tla tlapm` didn't notice that code reads or writes a static field if the class declares it with quotes, a number, a computed key or a private name, as in `static "count" = 0` or `static #count = 0`. It could then prove a claim about the field although an async function changes it.
