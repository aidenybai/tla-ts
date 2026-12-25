---
"tla": patch
---

Runs more loops of a TypeScript model's steps on the fast path, such as `for (const [id, session] of sessions) if (--session.ttl === 0) sessions.delete(id)`, loops over `Object.entries(record)` that change the values, and `const [oldest] = cache.keys()`.
