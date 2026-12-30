---
"tla": patch
---

Fixes `TLA.eq`, `TLA.unchanged` and `TLA.modifies` for values that hold a `RegExp`, the object of a primitive, such as `Object(1)`, an `Error` with a `cause`, or a `Date`, `Map` or `Set` with fields of its own. They took `/a/` and `/b/` for equal, so `tla` passed an invariant that was false. `tla tlapm` also proved that two lists of any length were equal when they held different dates, patterns or typed arrays.
