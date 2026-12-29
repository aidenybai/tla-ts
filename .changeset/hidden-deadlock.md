---
"tla": patch
---

`-checkDeadlock` stops with an error where a state stores a time and has a next step, in place of reporting no error. Such a step may need only some of the times that the clock can give, so `tla` could miss a deadlock. Releases since 0.0.22 passed such a model.
