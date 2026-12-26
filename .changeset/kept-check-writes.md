---
"tla": patch
---

Check exported functions with less work. After a call that wrote to an older object, tla-ts built every object and environment the call had made only to see whether the state changed. It now builds them only when the state did change.
