---
"tla": patch
---

`tla tlapm` and `prove()` pass every option of an object to the host's functions. They left out options that the object inherits or that aren't enumerable, so they proved false claims, such as that `Intl.NumberFormat` ignores an inherited `minimumFractionDigits`.
