---
"tla": patch
---

Checking a function that takes a type guard, such as `(value: A | B) => value is A`, is faster. For Effect's `Result.ts`, the whole check takes about 13% less CPU time.
