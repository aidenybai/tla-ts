---
"tla": patch
---

Proves programs that use `EventTarget`, `AbortController`, `DOMException`, `setTimeout`, `AsyncResource` or a subclass of `Array`. A step fires its timers before it ends, as in the model check.
