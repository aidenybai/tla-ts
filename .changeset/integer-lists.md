---
"tla": patch
---

Check loops that read arrays of whole numbers or use bit operators such as `|` and `>>` faster. A model whose step runs 600 turns of a loop with `| 0` takes 1.2 s of CPU time instead of 9.8 s.
