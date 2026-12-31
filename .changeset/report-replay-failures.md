---
"tla": patch
---

With `-continue`, tla-ts now reports the error TLC finds next after an invariant fails to evaluate, with its own trace and call stack. It used to print that error's call stack under the invariant's error.
