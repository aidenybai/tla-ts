---
"tla": patch
---

A type that a file declares itself and names `Set`, `Map`, `ReadonlySet`, `ReadonlyMap` or `Iterable` is no longer taken for JavaScript's. Before, a check called the export with real sets or maps, so it could miss an error, and a proof read the type as a set. A `Map` type with one type parameter crashed.
