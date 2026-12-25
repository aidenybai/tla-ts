---
"tla": patch
---

Checks a step that writes `stock[key]! -= 1`, or that sets or deletes the entry a `Map` loop visits, on the fast path.
