---
"tla": patch
---

Accept a primitive for an object type that names a type parameter. A program that passes a string as `Iterable<T>`, `ArrayLike<T>` or `{ length: T }` no longer fails with `-checkTypes`.
