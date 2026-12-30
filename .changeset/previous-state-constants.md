---
"tla": patch
---

A `TLA.always` or `TLA.constraint` rule that passes an untyped previous state to a helper, copies it or types it as `unknown` or `Record<string, any>` now sees the module's constants in it. They were missing, so a false rule could pass and a true one could be reported as violated.
