---
"tla": patch
---

`-checkTypes` now checks what a returned promise settles to in functions that aren't `async`. Such a function could promise a `number` and settle to a string, and the check passed. A run without the flag names these functions in its note.
