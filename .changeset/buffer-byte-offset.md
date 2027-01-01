---
"tla": patch
---

Fixes a false proof about the `byteOffset` of a `Buffer`. Node may put the bytes of `Buffer.from("abc")` anywhere in its pool, but `tla tlapm` proved `Buffer.from("abc").byteOffset === 0`. It now refuses to read the `byteOffset` of a `Buffer` in the pool. Others, such as `Buffer.alloc(3)`, have the `byteOffset` that Node gives them.
