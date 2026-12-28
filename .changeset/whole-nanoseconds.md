---
"tla": patch
---

No longer reports a run where one read of `performance.now()` equals a time between two nanoseconds, such as `5.001953125`, which Node can't return in the first 24.8 days of a process.
