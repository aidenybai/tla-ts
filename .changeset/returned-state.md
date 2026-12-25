---
"tla": patch
---

Treats a `const` object as state when a step changes it through what a function returns, such as `getRow(id).left -= 1`. Such a step may now call `process.exit()`, and traces show the object instead of `heap = 990`.
