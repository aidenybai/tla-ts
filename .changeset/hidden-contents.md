---
"tla": patch
---

`TLA.eq` and `TLA.unchanged` compare private fields, the bytes of buffers and typed arrays, and properties that aren't enumerable. They ignored these, so `tla` passed and `tla tlapm` proved that a method leaves its object unchanged when it writes a private field. They now refuse to compare two different `WeakMap`s, promises or iterators, whose contents JavaScript can't read.
