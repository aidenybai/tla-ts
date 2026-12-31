---
"tla": patch
---

`tla` reads a class field named `get` or `set` that is written with an escape and ended by a line break, such as `\u0067et`. The standard allows it. Before, the check stopped with "Keywords cannot contain escape characters", because V8 rejects such a class.
