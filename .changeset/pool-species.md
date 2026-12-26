---
"tla": patch
---

A check now stops when a program's own constructor would get the memory of Node's Buffer pool, instead of telling it that the first Buffer starts at 0.
