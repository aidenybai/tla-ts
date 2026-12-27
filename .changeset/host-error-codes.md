---
"tla": patch
---

A proof now reads the `code` of an error that Node's own functions throw, such as `ERR_OUT_OF_RANGE` from `Buffer.alloc(-1)`. Before, it read `undefined`, so it could prove a claim that is false in Node.
