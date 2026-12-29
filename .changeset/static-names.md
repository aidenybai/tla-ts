---
"tla": patch
---

Fixes false proofs about static fields. `tla tlapm` didn't notice that code reads or writes a static field if the class declares it with quotes, a number, a computed key or a private name, as in `static "count" = 0` or `static #count = 0`. It could then prove a claim about the field although an async function changes it.

Some valid programs are now refused, for example when code that tla-ts can't run, such as an async function, reads such a field. The same program with `Tool.count` was refused already. Move the field to a constant or a variable of the module.
