---
"tla": patch
---

`-coverage` no longer counts an `A \cdot B` that fails because the property that enables action composition is off. TLC stops before it counts the expression.
