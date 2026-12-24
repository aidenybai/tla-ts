---
"tla": patch
---

Checks TypeScript models faster. More of a model's functions run on the fast path, which skips the full JavaScript semantics:

- functions that find an item in a list and change it, or take an item off one list and add it to another
- `String`, `Number`, `Boolean`, `Infinity` and `NaN`
- loops, `switch`, `throw`, destructuring, optional chaining, template strings, bitwise operators, `Math.min`, `Math.max` and most array methods
- functions from imported files that also export a table, an object or a class that the model reads
- models whose starting values come from a function, as in `let board = makeBoard(3)`

A job queue with 3,085 states takes 1.3 s of CPU time instead of 5.5 s.

This also fixes a wrong pass: Node throws a `TypeError` where a function declares a `using` variable with an object that has no `Symbol.dispose` method.
