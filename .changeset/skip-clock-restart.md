---
"tla": patch
---

Starts a check faster when a step of the model always reads the clock, such as with `Date.now()`. Before, tla-ts compiled such a model twice.
