---
"tla": patch
---

`tla tlapm` and `prove()` see a write to the bytes that a typed array shares with another one. They proved false contracts, such as `TLA.unchanged(() => part)` after a write to `bytes`, where `part` is `bytes.subarray(0, 2)`.
