---
"tla": patch
---

Runs `structuredClone` as Node does for plain objects, class instances, arrays, `Map`, `Set` and `Date`, including the `DataCloneError` for a function or a symbol. Before, a check stopped where a program called it.
