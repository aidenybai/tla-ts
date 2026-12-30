---
"tla": patch
---

Fixes checks and proofs that `TLA.eq` and `TLA.unchanged` let pass when a class adds a private field to a plain object or an array. They now compare that field.
