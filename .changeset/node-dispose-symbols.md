---
"tla": patch
---

A check on Node 22 now has `Symbol.dispose` and `Symbol.asyncDispose`, as Node 22 does. They were `undefined`, so a class with both `[Symbol.dispose]()` and `[Symbol.asyncDispose]()` kept only one of the two methods.
