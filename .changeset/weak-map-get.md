---
"tla": patch
---

Prints a line when a function calls `get` on a `WeakMap` with its parameter, because the check tries none of the map's keys there. It printed the line only for `has` and `delete`.
