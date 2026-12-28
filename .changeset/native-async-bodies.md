---
"tla": patch
---

Checks async functions faster. A function that awaits, also inside `try` and `catch`, now stops and goes on in native code.
