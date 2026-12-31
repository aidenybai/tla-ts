---
"tla": patch
---

A check no longer stops at `substring` on a text made from `Math.random()`, such as `Math.random().toString(36).substring(2)`.
