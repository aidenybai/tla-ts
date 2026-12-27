---
"tla": patch
---

Fixes slow checks with `-coverage`. Since 0.0.32, each step searched the whole new state for sets that aren't listed yet, and one small class took nine times as long to check.
