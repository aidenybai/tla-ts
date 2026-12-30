---
"tla": patch
---

Fixes `TLA.eq` and `TLA.unchanged` for objects that differ in private fields only. They took such objects for equal, so `tla` passed false contracts and `tla tlapm` proved them. Both now compare private fields. They also compare what `URL`, `URLSearchParams`, `Headers`, `ArrayBuffer` and `DataView` hold. `pre` in a contract now gives an object with its old private fields, and a buffer with its old bytes. Two things can fail or stop that passed before. A private field that caches a value now counts as a change. `tla` stops when only the times of two `Event`s could tell them apart outside a step.
