---
"tla": patch
---

`tla` and `tla tlapm` refuse `pre`, `post` and `TLA.unchanged` of an object when the call changed its prototype or the target of its `Proxy`. They passed false contracts, such as `TLA.unchanged(() => proxy)` after a write to the target. Read the value inside the callback instead: `pre(() => held.total)`.
