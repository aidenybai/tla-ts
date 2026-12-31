---
"tla": patch
---

A check stops with an error where a fair action may need only some of the times that a state stores, instead of reporting no error. With `-checkDeadlock`, a check stops where no action is sure to run at every time that the state stores. This includes an action that calls `process.exit()` only at some of these times. Releases since 0.0.22 passed such models. tla-ts assumes that `Date.now()` reads later than 1970 and that `performance.now()` is above 0, so fake timers that start at 0 aren't covered.
