---
"tla": patch
---

Throws Node's `DataCloneError` where `structuredClone` gets a `Headers`. The check used to copy it as `{}`.
