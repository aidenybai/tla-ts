---
"tla": patch
---

A model that keeps its state in one object with methods, such as `const store = { total: 0, inc() { this.total += 1; } }`, runs on the fast path. A task store with 4,360 states checks about 8 times faster.
