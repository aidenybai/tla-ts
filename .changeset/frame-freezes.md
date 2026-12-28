---
"tla": patch
---

`TLA.modifies` sees more writes. `tla` missed a write to a static field of a class without a constructor. `tla tlapm` missed `Object.freeze` and a change of a property's attributes.
