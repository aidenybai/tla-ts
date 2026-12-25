---
"tla": patch
---

A model where one function has a `catch`, or uses `instanceof` with an error class, now runs its other functions on the fast path. Before, one such function kept the whole model off it. A job queue with 3,085 states takes 2.1 s of CPU time instead of 6.0 s.
