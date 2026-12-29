---
"tla": patch
---

A value made from `Math.random()` can now go through `pop`, `shift`, `Object.defineProperty`, `Object.create` and an error's `cause` in every mode. Before, a check with the step engine off stopped there, though the default one went on.
