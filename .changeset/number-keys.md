---
"tla": patch
---

Checks a step that reads or writes an object's number keys, such as `scores[id] = (scores[id] ?? 0) + 1`, on the fast path.
