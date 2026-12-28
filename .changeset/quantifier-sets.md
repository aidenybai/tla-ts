---
"tla": patch
---

`TLA.forall` and `TLA.exists` no longer ignore the set you pass. Both commands ignored it for a function without parameters, and `tla tlapm` ignored it for a function with typed parameters.
