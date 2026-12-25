---
"tla": patch
---

Checks a model that calls `sort`, `reverse`, `toSorted` or `toReversed` on an array it keeps on the fast path. A task board model with 35,358 states takes 5 s of CPU instead of 29 s.
