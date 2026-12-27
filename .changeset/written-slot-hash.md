---
"tla": patch
---

Fixes an outdated hash that a check on several workers could give a state after a clock time in it was renumbered. No check is known to report a different result because of it.
