---
"tla": patch
---

Checks a step whose helper calls `process.exit()`, such as `must(stock[key] > 0)`, on the fast path.
