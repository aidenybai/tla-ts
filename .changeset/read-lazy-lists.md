---
"tla": patch
---

Checking a function that takes a type guard, such as `(value: A | B) => value is A`, is faster. For Effect's `Option.ts`, checking takes about 13% less time.
