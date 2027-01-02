---
"tla": patch
---

`tla` no longer stops with `ReferenceError: l3 is not defined` where a step draws a record from `[f : Maps(S)]` and `Maps` builds a set of functions from a value of the state.
