---
"tla": patch
---

Treats a `const` object as state when a step changes it through another name, such as `const row = rows[index]; row.left -= 1`, a loop variable or a helper's parameter. Such a step may now call `process.exit()` or return a value, and traces show the object.
