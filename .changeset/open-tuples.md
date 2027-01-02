---
"tla": patch
---

Fixes false proofs about tuples. A caller may pass one tuple as two arguments, but `tla tlapm` and `prove()` took them for different objects, so they proved that a write to one leaves the other as it was. They also took an argument of type `[number, number?]` to have two elements, so they proved that its length is always 2.
