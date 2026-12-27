---
"tla": patch
---

`-simulate` now keeps the real `TLCGet("level")` of a state that repeats the one before it, after an invariant or a constraint reads `Trace`. It read as 0 before.
