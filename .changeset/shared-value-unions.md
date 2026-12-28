---
"tla": patch
---

Fixes a wrong pass in a model whose parameter type holds two JavaScript values that TLA+ writes the same way, such as `["a"] | { 1: "a" }`. tla-ts called the export with one of them and now passes both. It also lists some unions that it skipped before, such as `bigint | { a: 1 }`. A union of a type that a function makes only in part and an object with a field named `listed` no longer stops the check with a TLC error (#2713).
