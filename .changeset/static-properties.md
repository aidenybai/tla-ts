---
"tla": patch
---

`TLA.unchanged`, `TLA.eq`, `pre` and `post` see the static properties of a class and the properties of a function. They ignored these, so `tla` passed and `tla tlapm` proved that a call leaves a class unchanged when it writes `Counter.total`.
