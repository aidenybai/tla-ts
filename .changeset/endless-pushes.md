---
"tla": patch
---

Skip an exported function at once when its loop repeats the same turn and only adds to an array. tla-ts used to fill Node's heap before it skipped such a function.
