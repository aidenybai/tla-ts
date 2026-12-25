---
"tla": patch
---

An exported function with no parameters whose return type may be a boolean but needn't be, such as `boolean | undefined` or `any`, now stops the run when it returns `false`, even when it doesn't read the module's state. Before, the run passed.
