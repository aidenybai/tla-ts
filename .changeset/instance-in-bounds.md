---
"tla": patch
---

`tla` now finds the operators of a `LET` with an `INSTANCE` in the bounds of a function definition, such as `f[x \in LET M == INSTANCE Inner WITH N <- 3 IN M!Op]`.
