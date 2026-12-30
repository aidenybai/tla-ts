---
"tla": patch
---

Fixes false proofs about two sets, functions or `CHOOSE` expressions that use the variables around them in different places. `tla tlapm` proved that `{n \in Int : n = p - q}` equals `{n \in Int : n = q - p}` for all integers `p` and `q`. A result that an older version saved for such an obligation is proved again.
