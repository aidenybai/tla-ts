---
"tla": patch
---

`tla tlapm` proves a contract that calls a function with a `TLA.loopInvariant` again inside `pre`. It used to refuse when the function had made an array, because it took that array for one that the loop writes.
