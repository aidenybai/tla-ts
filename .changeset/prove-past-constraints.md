---
"tla": patch
---

Leaves `@constraint`, `@actionConstraint` and `@view` functions out of the invariants that `tla tlapm` proves about a TypeScript file, so one file can bound its model check and still be proved for every value.
