---
"tla": patch
---

A label in the domain of a function definition belongs to the definition around the function, as in SANY. tla-ts refused `LET f[y \in L:: S] == 1 IN f` with "Label L must contain formal parameter". A selection such as `E!L` now finds that label, and also finds a label in the `WITH` of a `LET` instance.
