---
"tla": patch
---

Ends a check early again where a counter that nothing reads is 2^30 or more, such as `store.count++` from 3000000000. A counter within 500,000 of 2^53 doesn't end the check early, as `++` stops changing it there.
