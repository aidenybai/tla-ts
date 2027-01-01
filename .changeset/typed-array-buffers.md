---
"tla": patch
---

`tla tlapm` and `prove()` run code that reads the `buffer` of a typed array or a `DataView`, or calls `transfer` on an `ArrayBuffer`. They stopped with "tla-ts can't prove a call of the host's buffer". They still refuse a method of a typed array whose buffer is gone, and the `buffer` of an array that Node made, such as `Buffer.from("a")`.
