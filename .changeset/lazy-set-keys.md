---
"tla": patch
---

Comparing two sets with `=`, or looking up a function key, now fails as TLC does on elements that can't be compared, such as `(UNION SUBSET {{1} \X {1, 2}}) = UNION SUBSET {{"a"} \X {1}}`.
