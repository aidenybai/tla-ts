---
"tla": patch
---

Checks async functions faster where an expression goes on after an `await`, as in `total += await read()`, and where a `finally` block awaits.
