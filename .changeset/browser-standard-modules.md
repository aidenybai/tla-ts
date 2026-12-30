---
"tla": patch
---

`check` now loads `Bags`, `Reals`, `Json`, `TLCExt` and the other standard modules where Node's `process` is missing, as in a browser. It failed with "tla-ts could not load SANY standard module data synchronously".
