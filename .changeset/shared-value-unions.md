---
"tla": patch
---

Fixes a wrong pass in a model whose parameter type holds two JavaScript values that TLA+ writes the same way, such as `["a"] | { 1: "a" }`. tla-ts called the export with one of them and now passes both. It also lists some unions that it skipped before, such as `bigint | { a: 1 }`. Three kinds of unions no longer stop the check with a TLC error: objects whose field is `unknown` in one member and an array in another, objects whose field is a Set in one member and `null` in another, and a type that a function makes only in part beside an object with a field named `listed` (#2713).
