---
"tla": patch
---

A check with a fair action stops with an error where the action may need only some of the times that a state stores, in place of reporting no error. `-checkDeadlock` uses the same rule, so it stops only where no action can take every stored time. Releases since 0.0.22 passed such a model.
