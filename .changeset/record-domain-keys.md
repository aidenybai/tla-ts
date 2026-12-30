---
"tla": patch
---

`tla` now hands a worker the state it was given when the state holds both `{}` and `{"": 7}`, or fields whose names hold a NUL.
