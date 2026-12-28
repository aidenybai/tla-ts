---
"tla": patch
---

Tells a literal type such as `0.5`, `4294967296` or `5n` from every other number or bigint. A function with the return type `0.5` that returns 0.7 is now reported, and the type predicate `value is 0.5` no longer accepts every number.
