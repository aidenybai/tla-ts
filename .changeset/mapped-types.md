---
"tla": patch
---

Resolve a mapped type such as `Partial<T>` for the type that a check gives `T`. A function that returns a number as `Partial<T>` no longer gets a false note, or a failure with `-checkTypes`. TLA-ts now also checks the fields of `Partial`, `Required`, `Readonly`, `Pick`, `Omit` and `Record` types.
