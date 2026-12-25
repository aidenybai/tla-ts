---
"tla": patch
---

Runs `new Map(...)`, `Object.fromEntries(...)`, `map.entries()` and a spread of a `Map` on the fast path in a TypeScript model's steps, such as `tasks = new Map([...tasks].filter(([key]) => key !== id))`.
