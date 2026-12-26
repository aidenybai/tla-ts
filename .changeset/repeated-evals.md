---
"tla": patch
---

Fix checks that never finished when an exported function calls `eval` or `Function`. Every call made a new state, even when nothing else changed.
