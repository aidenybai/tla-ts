---
"tla-ts": patch
---

Promise callbacks run in native code, and a promise chain that never ends now counts toward `maxHeapObjects`.
