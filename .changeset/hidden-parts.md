---
"tla": patch
---

`pre`, `post` and `TLA.unchanged` see the old values that an object takes from its prototype or from the target of its `Proxy`. `tla` and `tla tlapm` passed false contracts, such as `TLA.unchanged(() => proxy)` after a write to the target. Both still refuse an instance of a class when the call changed the class's prototype.
