---
"tla": patch
---

The position that tla-ts prints for an expression no longer moves when a tab follows a string. For `x + "ab"` with a tab after it, it printed an end column of 23 where TLC prints 21.
