---
"tla": patch
---

A check of a TypeScript file whose state holds the built-in objects, such as one that uses a `WeakMap`, now uses less CPU time and memory. A step that changes one object no longer rebuilds and stores the 255 objects next to it.
