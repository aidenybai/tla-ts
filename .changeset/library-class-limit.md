---
"tla": patch
---

Stops `check` with an error when an exported class passes 1,000 states. It returned `success` before, although it had left out the later states.
