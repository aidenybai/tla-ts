---
"tla": patch
---

`tla tlapm` no longer proves a false law whose inner `TLA.forall` or `TLA.exists` calls `TLA.assume`, and both commands read `TLA.assume(() => fact)` in a contract.
