---
"tla": patch
---

A step that raises a counter inside an expression, such as `jobs.push({ id: nextId++ })`, runs on the fast path.
