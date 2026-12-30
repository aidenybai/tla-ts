---
"tla": patch
---

Checks programs that call `Object.prototype.toString` in less time. `TLA.eq` calls it for each class instance that it compares.
