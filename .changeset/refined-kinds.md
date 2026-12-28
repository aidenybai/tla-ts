---
"tla": patch
---

Stops `TLA.refines` where a step replaces a value by a different one that has the same TLA+ value, such as one Date by another or `[]` by `{}`. Such a step used to pass as one that changes nothing.
