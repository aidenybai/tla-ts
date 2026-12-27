---
"tla": patch
---

`TLCGet("diameter")` and `TLCGet("stats").diameter` now read as 1 in a `POSTCONDITION` when the search keeps no initial state, as in TLC. They read as 0 before.
