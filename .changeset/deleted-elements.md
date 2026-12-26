---
"tla": patch
---

Calls a function with each value that a `Set` holds, or each key of a `Map`, when it passes its parameter to `delete`, as it does for `has`. Before, a function such as `unsubscribe(listener)` never removed anything in a check, because each call got a new object.
