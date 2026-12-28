---
"tla": patch
---

`tla tlapm` no longer proves a false contract that calls a function in `pre` which writes to a `Map` or a `Set`. The write used to change the state from before the call too.
