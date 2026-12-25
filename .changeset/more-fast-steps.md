---
"tla": patch
---

Runs more of a TypeScript model's functions on the fast path:

- helpers that change the object they're given, such as `claim(worker, task)`
- `Map` entries that a function gets and changes, and loops over a `Map` or a filtered list that change what they visit
- `forEach`, `for...in`, labelled `break` and `condition && change()`
- objects and arrays that a function builds step by step before it stores them
- functions declared inside a function, which can read its parameters
- default parameters, rest patterns, `delete`, `??=`, `||=`, `&&=` and swaps such as `[a, b] = [b, a]`
- `list.length = 0`, `flatMap`, `reverse`, `clear`, `Number.parseInt` and string methods such as `padStart`

A task tracker with 86,445 states takes 22 s of CPU time instead of 405 s.

A function expression with its own name, such as `const count = function step() { … }`, now calls itself where the module also has a function `step`. The fast path called the other one.
