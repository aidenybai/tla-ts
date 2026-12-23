---
"tla": patch
---

Models run faster when a function sorts an array of objects, or builds an array or an object that it only reads, such as `runs.map((run, index) => ({ run, index }))`. A model from #2828 with 21,845 states takes 4 s of CPU time instead of 12 s.
