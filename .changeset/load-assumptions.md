---
"tla": patch
---

A top-level `TLA.assume` takes a named function and facts about the state as the program loads. `TLA.assume` in an invariant or a temporal property is an error, because it would hide states.
