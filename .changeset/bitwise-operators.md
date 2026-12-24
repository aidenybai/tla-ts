---
"tla": patch
---

Models that use bitwise operators, such as `flags & ~mask` or `(index - 1) >>> 1`, run faster. A model of React's lanes with 1,280 states takes 1.0 s of CPU time instead of 2.9 s.
