---
"tla": patch
---

Check functions that loop over whole numbers faster. A model whose step runs a loop of 600 sums takes 1.2 s of CPU time instead of 13 s. Some of these loops had become slower than in 0.0.25.
