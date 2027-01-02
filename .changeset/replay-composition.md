---
"tla": patch
---

`-coverage` now works on specs that compose actions with `A \cdot B`, which TLC enables with `-Dtlc2.tool.impl.Tool.cdot=true`. Before, tla-ts stopped with a false "either undefined or not an operator" error. An error inside `A \cdot B` now prints the same message and call stack as in TLC.
