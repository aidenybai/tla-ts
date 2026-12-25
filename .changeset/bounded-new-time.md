---
"tla": patch
---

Fixes false theorems that `tla tlapm` and `prove()` proved with `PTL`. A step that holds only in the current state, such as one under `ASSUME NEW f \in {x}` with a variable `x`, no longer counts as true in every state.
